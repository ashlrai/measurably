#[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux"))]
use std::io::{Read, Write};

#[cfg(any(test, target_os = "macos", target_os = "windows", target_os = "linux"))]
use measurably_contracts::{
    PromptEvaluatedEventV1, SourceFamilyV1, SourceSurfaceV1, TaskProfileV1,
};
#[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux"))]
use measurably_ipc::{
    AgentIpcV2Client, IpcError, read_server_message_v2, write_encoded_client_request_v2,
};
#[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux"))]
use measurably_keystore::OsKeyStore;
#[cfg(any(test, target_os = "macos", target_os = "windows", target_os = "linux"))]
use measurably_keystore::{AdapterIdentity, KeyStore, KeyStoreError, SecretPurpose};
use serde::Serialize;
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{Emitter, Manager};
use tauri::{
    menu::{Menu, MenuItem},
    tray::TrayIconBuilder,
};
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};
#[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux"))]
use zeroize::Zeroize;

mod composer_overlay;
mod local_model;
mod prompt_vault;
mod prompt_vault_path;
mod voice_runtime;

const SNAPSHOT_SCHEMA_VERSION: &str = "desktop.snapshot.1";
const SETUP_SCHEMA_VERSION: &str = "desktop.setup.1";
const HISTORY_LIMIT: usize = 50;
const COMPANION_EVENT: &str = "measurably://open-coach";
#[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux"))]
const DESKTOP_ADAPTER_VERSION: &str = env!("CARGO_PKG_VERSION");

#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
enum ComponentState {
    #[allow(dead_code)]
    Ready,
    Unavailable,
    Disabled,
}

#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
struct ComponentStatus {
    state: ComponentState,
    code: &'static str,
    label: &'static str,
    detail: &'static str,
}

#[allow(dead_code)]
#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
enum HistorySourceFamily {
    Measurably,
    Codex,
    Claude,
    Chatgpt,
    Gemini,
    Grok,
    Deepseek,
    Perplexity,
    Copilot,
    OtherVersioned,
}

#[allow(dead_code)]
#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
enum HistorySourceSurface {
    Cli,
    Desktop,
    Browser,
    TerminalHost,
    ExplicitEditor,
    Import,
}

#[allow(dead_code)]
#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
enum HistoryTaskProfile {
    Build,
    Decide,
    Create,
    Operate,
    Learn,
    Unknown,
}

/// Content-free UI projection for a future persisted `prompt_evaluated` event.
/// The desktop boundary must never grow prompt, completion, command, file, or
/// free-form content fields.
#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
struct DerivedHistoryEvent {
    event_id: String,
    occurred_at: String,
    source_family: HistorySourceFamily,
    source_surface: HistorySourceSurface,
    task_profile: HistoryTaskProfile,
    readiness_overall: u8,
    confidence: Option<u8>,
    engine_version: String,
}

#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
struct HistorySnapshot {
    state: ComponentState,
    limit: usize,
    events: Vec<DerivedHistoryEvent>,
}

#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
struct PrivacyStatus {
    data_class: &'static str,
    content_stored: bool,
    content_transmitted: bool,
}

#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
struct DesktopSnapshot {
    schema_version: &'static str,
    platform: &'static str,
    agent: ComponentStatus,
    encrypted_store: ComponentStatus,
    adapters: ComponentStatus,
    network: ComponentStatus,
    history: HistorySnapshot,
    privacy: PrivacyStatus,
}

#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
enum SetupState {
    Ready,
    ActionRequired,
    Blocked,
    NotVerified,
}

#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
struct SetupStep {
    id: &'static str,
    state: SetupState,
    label: &'static str,
    detail: &'static str,
}

/// Content-free declaration of what this source candidate can actually set up.
///
/// This intentionally reports build capabilities rather than inspecting paths,
/// processes, browser profiles, or other applications. Installation and every
/// capture authorization remain separate, explicit user actions.
#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
struct DesktopSetupStatus {
    schema_version: &'static str,
    platform: &'static str,
    release_stage: &'static str,
    automatic_capture_enabled: bool,
    automatic_send_enabled: bool,
    trusted_installer_available: bool,
    physical_acceptance: &'static str,
    package_targets: Vec<&'static str>,
    companion_mode_enabled: bool,
    companion_shortcut: Option<&'static str>,
    companion_tray_available: bool,
    steps: Vec<SetupStep>,
}

#[derive(Default)]
struct CompanionRuntimeState {
    shortcut_registered: AtomicBool,
    tray_available: AtomicBool,
}

fn companion_shortcut_label(platform: &str) -> Option<&'static str> {
    match platform {
        "macos" => Some("Command+Shift+M"),
        "windows" | "linux" => Some("Control+Shift+M"),
        _ => None,
    }
}

fn companion_shortcut() -> Shortcut {
    #[cfg(target_os = "macos")]
    let modifier = Modifiers::SUPER | Modifiers::SHIFT;
    #[cfg(not(target_os = "macos"))]
    let modifier = Modifiers::CONTROL | Modifiers::SHIFT;
    Shortcut::new(Some(modifier), Code::KeyM)
}

fn setup_status_for(
    platform: &'static str,
    companion_mode_enabled: bool,
    companion_tray_available: bool,
) -> DesktopSetupStatus {
    let (package_targets, agent_step) = match platform {
        "macos" => (
            vec!["app", "dmg"],
            SetupStep {
                id: "agent_runtime",
                state: SetupState::ActionRequired,
                label: "Manual setup required",
                detail: "Authenticated agent source is available, but no per-user startup service is installed by this app.",
            },
        ),
        "linux" => (
            vec!["deb", "rpm", "appimage"],
            SetupStep {
                id: "agent_runtime",
                state: SetupState::ActionRequired,
                label: "Manual setup required",
                detail: "Authenticated agent source is available, but no systemd user service or XDG startup entry is installed by this app.",
            },
        ),
        "windows" => (
            vec!["nsis", "msi"],
            SetupStep {
                id: "agent_runtime",
                state: SetupState::Blocked,
                label: "Installation not accepted",
                detail: "Authenticated named-pipe agent source is implemented, but the installer-managed service lifecycle and native device acceptance are not complete.",
            },
        ),
        _ => (
            Vec::new(),
            SetupStep {
                id: "agent_runtime",
                state: SetupState::Blocked,
                label: "Unsupported platform",
                detail: "This operating system has no supported local-agent transport.",
            },
        ),
    };

    DesktopSetupStatus {
        schema_version: SETUP_SCHEMA_VERSION,
        platform,
        release_stage: "source_candidate",
        automatic_capture_enabled: false,
        automatic_send_enabled: false,
        trusted_installer_available: false,
        physical_acceptance: "not_run",
        package_targets,
        companion_mode_enabled,
        companion_shortcut: companion_shortcut_label(platform),
        companion_tray_available,
        steps: vec![
            SetupStep {
                id: "owned_editor",
                state: SetupState::Ready,
                label: "Available",
                detail: "Prompt coaching works only with text the user enters into Measurably and never auto-sends it.",
            },
            SetupStep {
                id: "companion_access",
                state: if companion_mode_enabled {
                    SetupState::Ready
                } else {
                    SetupState::ActionRequired
                },
                label: if companion_mode_enabled {
                    "Shortcut ready"
                } else {
                    "Shortcut unavailable"
                },
                detail: if companion_mode_enabled {
                    "The global shortcut opens and focuses the owned editor without reading the active app or clipboard."
                } else {
                    "The owned editor remains available in the app, but its global shortcut could not be registered."
                },
            },
            SetupStep {
                id: "tray_access",
                state: if companion_tray_available {
                    SetupState::Ready
                } else {
                    SetupState::ActionRequired
                },
                label: if companion_tray_available {
                    "Tray ready"
                } else {
                    "Tray unavailable"
                },
                detail: if companion_tray_available {
                    "The tray can open, hide, or quit Measurably without reading another application."
                } else {
                    "The owned editor remains available even though this desktop session could not create a tray item."
                },
            },
            agent_step,
            SetupStep {
                id: "credentials",
                state: SetupState::ActionRequired,
                label: "Not provisioned here",
                detail: "Credential creation and each adapter authorization require separate explicit commands; this app never creates fallback keys.",
            },
            SetupStep {
                id: "capture_adapters",
                state: SetupState::Blocked,
                label: "Not installed by this app",
                detail: "Codex and Claude Code hooks require the separate source-setup command; browser and other terminal adapters are not enabled here.",
            },
            SetupStep {
                id: "focused_field",
                state: if platform == "macos" {
                    SetupState::ActionRequired
                } else {
                    SetupState::Blocked
                },
                label: if platform == "macos" {
                    "Explicit opt-in available"
                } else {
                    "Native adapter unavailable"
                },
                detail: if platform == "macos" {
                    "A signed-app allowlisted Claude and Codex overlay is available after explicit Accessibility permission and per-session enablement. Prompt text is read only when Improve is clicked, and Apply never submits."
                } else {
                    "Use the owned-editor shortcut on this platform while the native focused-composer adapter remains unavailable."
                },
            },
            SetupStep {
                id: "package_trust",
                state: SetupState::NotVerified,
                label: "Not release verified",
                detail: "Signing, notarization or publisher trust, upgrade behavior, and physical-device acceptance remain open gates.",
            },
        ],
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum SnapshotFailure {
    CredentialMissing,
    CredentialUnavailable,
    CredentialLocked,
    CredentialDenied,
    CredentialCorrupt,
    TransportUnavailable,
    #[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux"))]
    ProtocolFailure,
}

impl SnapshotFailure {
    const fn code(self) -> &'static str {
        match self {
            Self::CredentialMissing => "desktop_credential_missing",
            Self::CredentialUnavailable => "credential_store_unavailable",
            Self::CredentialLocked => "credential_store_locked",
            Self::CredentialDenied => "credential_access_denied",
            Self::CredentialCorrupt => "desktop_credential_corrupt",
            Self::TransportUnavailable => "local_agent_unreachable",
            #[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux"))]
            Self::ProtocolFailure => "agent_protocol_failed",
        }
    }

    const fn detail(self) -> &'static str {
        match self {
            Self::CredentialMissing => {
                "The desktop authentication credential has not been provisioned."
            }
            Self::CredentialUnavailable => "The operating-system credential store is unavailable.",
            Self::CredentialLocked => "Unlock the operating-system credential store to connect.",
            Self::CredentialDenied => "Credential access was denied for this desktop process.",
            Self::CredentialCorrupt => "The desktop authentication credential failed validation.",
            Self::TransportUnavailable => "The per-user local agent endpoint is unavailable.",
            #[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux"))]
            Self::ProtocolFailure => {
                "The local agent did not complete the authenticated desktop protocol."
            }
        }
    }
}

fn network_status() -> ComponentStatus {
    ComponentStatus {
        state: ComponentState::Disabled,
        code: "network_disabled",
        label: "Cloud off",
        detail: "History stays local. Optional model calls require explicit loopback-only opt-in.",
    }
}

fn privacy_status() -> PrivacyStatus {
    PrivacyStatus {
        data_class: "derived_only",
        content_stored: false,
        content_transmitted: false,
    }
}

fn unavailable_snapshot(failure: SnapshotFailure) -> DesktopSnapshot {
    DesktopSnapshot {
        schema_version: SNAPSHOT_SCHEMA_VERSION,
        platform: measurably_platform::current_platform_plan().os,
        agent: ComponentStatus {
            state: ComponentState::Unavailable,
            code: failure.code(),
            label: "Not connected",
            detail: failure.detail(),
        },
        encrypted_store: ComponentStatus {
            state: ComponentState::Unavailable,
            code: "agent_status_unavailable",
            label: "Not verified",
            detail: "Encrypted history status could not be verified through the local agent.",
        },
        adapters: ComponentStatus {
            state: ComponentState::Unavailable,
            code: "desktop_authentication_unavailable",
            label: "Not authenticated",
            detail: "The desktop has not completed authenticated local-agent access.",
        },
        network: network_status(),
        history: HistorySnapshot {
            state: ComponentState::Unavailable,
            limit: HISTORY_LIMIT,
            events: Vec::new(),
        },
        privacy: privacy_status(),
    }
}

#[cfg(any(test, target_os = "macos", target_os = "windows", target_os = "linux"))]
fn ready_snapshot(events: Vec<PromptEvaluatedEventV1>) -> Result<DesktopSnapshot, SnapshotFailure> {
    let history_events = events
        .iter()
        .take(HISTORY_LIMIT)
        .map(DerivedHistoryEvent::try_from)
        .collect::<Result<Vec<_>, _>>()?;
    Ok(DesktopSnapshot {
        schema_version: SNAPSHOT_SCHEMA_VERSION,
        platform: measurably_platform::current_platform_plan().os,
        agent: ComponentStatus {
            state: ComponentState::Ready,
            code: "local_agent_authenticated",
            label: "Connected",
            detail: "Authenticated agent-ipc.2 health and history requests succeeded.",
        },
        encrypted_store: ComponentStatus {
            state: ComponentState::Ready,
            code: "encrypted_store_ready",
            label: "Ready",
            detail: "The local agent reports encrypted derived-event history ready.",
        },
        // Health proves the authentication subsystem and this desktop role,
        // not that any capture adapter is currently installed or active.
        adapters: ComponentStatus {
            state: ComponentState::Unavailable,
            code: "capture_sources_unverified",
            label: "Not verified",
            detail: "Agent health does not report whether capture sources are active.",
        },
        network: network_status(),
        history: HistorySnapshot {
            state: ComponentState::Ready,
            limit: HISTORY_LIMIT,
            events: history_events,
        },
        privacy: privacy_status(),
    })
}

#[cfg(any(test, target_os = "macos", target_os = "windows", target_os = "linux"))]
impl TryFrom<&PromptEvaluatedEventV1> for DerivedHistoryEvent {
    type Error = SnapshotFailure;

    fn try_from(event: &PromptEvaluatedEventV1) -> Result<Self, Self::Error> {
        Ok(Self {
            event_id: event.event_id().to_owned(),
            occurred_at: event.occurred_at().to_owned(),
            source_family: match event.source().family {
                SourceFamilyV1::Measurably => HistorySourceFamily::Measurably,
                SourceFamilyV1::Codex => HistorySourceFamily::Codex,
                SourceFamilyV1::Claude => HistorySourceFamily::Claude,
                SourceFamilyV1::Chatgpt => HistorySourceFamily::Chatgpt,
                SourceFamilyV1::Gemini => HistorySourceFamily::Gemini,
                SourceFamilyV1::Grok => HistorySourceFamily::Grok,
                SourceFamilyV1::Deepseek => HistorySourceFamily::Deepseek,
                SourceFamilyV1::Perplexity => HistorySourceFamily::Perplexity,
                SourceFamilyV1::Copilot => HistorySourceFamily::Copilot,
                SourceFamilyV1::OtherVersioned => HistorySourceFamily::OtherVersioned,
            },
            source_surface: match event.source().surface {
                SourceSurfaceV1::Cli => HistorySourceSurface::Cli,
                SourceSurfaceV1::Desktop => HistorySourceSurface::Desktop,
                SourceSurfaceV1::Browser => HistorySourceSurface::Browser,
                SourceSurfaceV1::TerminalHost => HistorySourceSurface::TerminalHost,
                SourceSurfaceV1::ExplicitEditor => HistorySourceSurface::ExplicitEditor,
                SourceSurfaceV1::Import => HistorySourceSurface::Import,
            },
            task_profile: match event.context().task_profile {
                TaskProfileV1::Build => HistoryTaskProfile::Build,
                TaskProfileV1::Decide => HistoryTaskProfile::Decide,
                TaskProfileV1::Create => HistoryTaskProfile::Create,
                TaskProfileV1::Operate => HistoryTaskProfile::Operate,
                TaskProfileV1::Learn => HistoryTaskProfile::Learn,
                TaskProfileV1::Unknown => HistoryTaskProfile::Unknown,
            },
            readiness_overall: event.overall().ok_or(SnapshotFailure::ProtocolFailure)?,
            confidence: event.readiness().map(|readiness| readiness.confidence),
            engine_version: event.engine_version().to_owned(),
        })
    }
}

#[cfg(any(test, target_os = "macos", target_os = "windows", target_os = "linux"))]
fn map_key_store_error(error: KeyStoreError) -> SnapshotFailure {
    match error {
        KeyStoreError::Unavailable => SnapshotFailure::CredentialUnavailable,
        KeyStoreError::Locked => SnapshotFailure::CredentialLocked,
        KeyStoreError::Denied => SnapshotFailure::CredentialDenied,
        KeyStoreError::Corrupt => SnapshotFailure::CredentialCorrupt,
    }
}

#[cfg(any(test, target_os = "macos", target_os = "windows", target_os = "linux"))]
fn snapshot_with<K, Q>(key_store: &K, query: Q) -> DesktopSnapshot
where
    K: KeyStore + ?Sized,
    Q: FnOnce(&[u8; 32]) -> Result<Vec<PromptEvaluatedEventV1>, SnapshotFailure>,
{
    let key = match key_store.load(SecretPurpose::AdapterAuthentication(
        AdapterIdentity::Desktop,
    )) {
        Ok(Some(key)) => key,
        Ok(None) => return unavailable_snapshot(SnapshotFailure::CredentialMissing),
        Err(error) => return unavailable_snapshot(map_key_store_error(error)),
    };
    match key.expose(query) {
        Ok(events) => ready_snapshot(events).unwrap_or_else(unavailable_snapshot),
        Err(failure) => unavailable_snapshot(failure),
    }
}

#[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux"))]
fn query_agent_stream(
    stream: &mut (impl Read + Write),
    mut authentication_secret: [u8; 32],
) -> Result<Vec<PromptEvaluatedEventV1>, SnapshotFailure> {
    let client = AgentIpcV2Client::new(
        AdapterIdentity::Desktop.adapter_id(),
        DESKTOP_ADAPTER_VERSION,
        authentication_secret,
    );
    authentication_secret.zeroize();
    let mut client = client.map_err(|_| SnapshotFailure::ProtocolFailure)?;

    let hello = client
        .begin_handshake()
        .map_err(|_| SnapshotFailure::ProtocolFailure)?;
    let challenge =
        exchange_request(stream, hello).map_err(|_| SnapshotFailure::ProtocolFailure)?;
    let authentication = client
        .accept_challenge(challenge)
        .map_err(|_| SnapshotFailure::ProtocolFailure)?;
    let authenticated =
        exchange_request(stream, authentication).map_err(|_| SnapshotFailure::ProtocolFailure)?;
    client
        .accept_authenticated(authenticated)
        .map_err(|_| SnapshotFailure::ProtocolFailure)?;

    let health = exchange_request(
        stream,
        client
            .health_request()
            .map_err(|_| SnapshotFailure::ProtocolFailure)?,
    )
    .map_err(|_| SnapshotFailure::ProtocolFailure)?;
    client
        .accept_health(health)
        .map_err(|_| SnapshotFailure::ProtocolFailure)?;

    let history = exchange_request(
        stream,
        client
            .history_request(HISTORY_LIMIT as u16)
            .map_err(|_| SnapshotFailure::ProtocolFailure)?,
    )
    .map_err(|_| SnapshotFailure::ProtocolFailure)?;
    client
        .accept_history(history)
        .map(|page| page.into_events())
        .map_err(|_| SnapshotFailure::ProtocolFailure)
}

#[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux"))]
struct DesktopProtocolError;

#[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux"))]
impl From<IpcError> for DesktopProtocolError {
    fn from(_: IpcError) -> Self {
        Self
    }
}

#[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux"))]
fn exchange_request(
    stream: &mut (impl Read + Write),
    request: measurably_ipc::EncodedClientRequestV2,
) -> Result<measurably_ipc::ServerMessageV2, DesktopProtocolError> {
    write_encoded_client_request_v2(stream, request).map_err(DesktopProtocolError::from)?;
    read_server_message_v2(stream)
        .map_err(DesktopProtocolError::from)?
        .ok_or(DesktopProtocolError)
}

#[tauri::command]
fn desktop_snapshot() -> DesktopSnapshot {
    #[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux"))]
    {
        let key_store = OsKeyStore::new();
        snapshot_with(&key_store, |secret| {
            let mut stream = connect_live_agent(&key_store)?;
            query_agent_stream(&mut stream, *secret)
        })
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows", target_os = "linux")))]
    {
        unavailable_snapshot(SnapshotFailure::TransportUnavailable)
    }
}

#[tauri::command]
fn desktop_setup_status(state: tauri::State<'_, CompanionRuntimeState>) -> DesktopSetupStatus {
    setup_status_for(
        measurably_platform::current_platform_plan().os,
        state.shortcut_registered.load(Ordering::Relaxed),
        state.tray_available.load(Ordering::Relaxed),
    )
}

#[tauri::command]
async fn local_voice_status() -> voice_runtime::VoiceRuntimeStatus {
    tauri::async_runtime::spawn_blocking(voice_runtime::runtime_status)
        .await
        // A worker failure reveals no runtime, path, token, or transcript detail.
        .unwrap_or_else(|_| voice_runtime::worker_failure_status())
}

#[tauri::command]
async fn local_model_transcribe(
    request: voice_runtime::VoiceTranscriptionRequest,
) -> Result<voice_runtime::VoiceTranscription, String> {
    tauri::async_runtime::spawn_blocking(move || voice_runtime::transcribe_from_env(request))
        .await
        .unwrap_or_else(|_| Err("runtime_unavailable".to_owned()))
}

#[cfg(any(target_os = "macos", target_os = "linux"))]
fn connect_live_agent(
    _key_store: &OsKeyStore,
) -> Result<measurably_platform::local_ipc::VerifiedLocalStream, SnapshotFailure> {
    measurably_platform::local_ipc::connect_default()
        .map_err(|_| SnapshotFailure::TransportUnavailable)
}

#[cfg(target_os = "windows")]
fn connect_live_agent(
    key_store: &OsKeyStore,
) -> Result<measurably_platform::local_ipc::VerifiedLocalStream, SnapshotFailure> {
    let endpoint = key_store
        .load(SecretPurpose::IpcEndpointCapability)
        .map_err(map_key_store_error)?
        .ok_or(SnapshotFailure::TransportUnavailable)?;
    endpoint
        .expose(measurably_platform::local_ipc::connect_default)
        .map_err(|_| SnapshotFailure::TransportUnavailable)
}

fn open_prompt_coach(app: &tauri::AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
        let _ = window.emit(COMPANION_EVENT, ());
    }
}

fn main() {
    tauri::Builder::default()
        .manage(local_model::LocalModelState::default())
        .manage(prompt_vault::PromptVaultRuntime::default())
        .manage(CompanionRuntimeState::default())
        .manage(composer_overlay::ComposerOverlayRuntime::new())
        .setup(|app| {
            composer_overlay::build_window(app)?;
            composer_overlay::start_monitor(app.handle());
            let shortcut = companion_shortcut();
            let handled_shortcut = shortcut;
            let shortcut_plugin_ready = app
                .handle()
                .plugin(
                    tauri_plugin_global_shortcut::Builder::new()
                        .with_handler(move |app, registered, event| {
                            if registered == &handled_shortcut
                                && event.state() == ShortcutState::Pressed
                            {
                                open_prompt_coach(app);
                            }
                        })
                        .build(),
                )
                .is_ok();

            let registered =
                shortcut_plugin_ready && app.global_shortcut().register(shortcut).is_ok();
            app.state::<CompanionRuntimeState>()
                .shortcut_registered
                .store(registered, Ordering::Relaxed);

            let tray_available = (|| -> tauri::Result<()> {
                let open_item =
                    MenuItem::with_id(app, "open-coach", "Open Prompt Coach", true, None::<&str>)?;
                let hide_item = MenuItem::with_id(
                    app,
                    "hide",
                    "Hide Window (Keeps Draft in Memory)",
                    true,
                    None::<&str>,
                )?;
                let quit_item =
                    MenuItem::with_id(app, "quit", "Quit Measurably", true, None::<&str>)?;
                let menu = Menu::with_items(app, &[&open_item, &hide_item, &quit_item])?;
                let mut tray = TrayIconBuilder::with_id("measurably-companion")
                    .tooltip("Measurably prompt coach")
                    .menu(&menu)
                    .show_menu_on_left_click(true)
                    .on_menu_event(|app, event| match event.id.as_ref() {
                        "open-coach" => open_prompt_coach(app),
                        "hide" => {
                            if let Some(window) = app.get_webview_window("main") {
                                let _ = window.hide();
                            }
                        }
                        "quit" => app.exit(0),
                        _ => {}
                    });
                if let Some(icon) = app.default_window_icon() {
                    tray = tray.icon(icon.clone());
                }
                tray.build(app)?;
                Ok(())
            })()
            .is_ok();
            app.state::<CompanionRuntimeState>()
                .tray_available
                .store(tray_available, Ordering::Relaxed);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            desktop_snapshot,
            desktop_setup_status,
            local_model::local_model_rewrite,
            local_model::local_model_embed,
            local_model::local_model_cancel,
            local_model::local_model_set_enabled,
            prompt_vault::prompt_vault_status,
            prompt_vault::prompt_vault_list,
            prompt_vault::prompt_vault_get,
            prompt_vault::prompt_vault_save,
            prompt_vault::prompt_vault_delete,
            prompt_vault::prompt_vault_delete_all,
            prompt_vault::prompt_vault_search,
            prompt_vault::prompt_vault_open_library,
            composer_overlay::composer_overlay_status,
            composer_overlay::composer_overlay_request_access,
            composer_overlay::composer_overlay_set_enabled,
            composer_overlay::composer_overlay_read_prompt,
            composer_overlay::composer_overlay_replace_prompt,
            composer_overlay::composer_overlay_resize,
            composer_overlay::composer_overlay_dismiss,
            local_voice_status,
            local_model_transcribe
        ])
        .run(tauri::generate_context!())
        .expect("failed to run Measurably desktop");
}

#[cfg(test)]
mod tests {
    use super::*;
    use measurably_contracts::{CoreRecordedAt, UnrecordedPromptEvaluatedV1};
    use measurably_ipc::{
        create_server_finished_v2, derive_session_encryption_key_v2,
        verify_client_request_authentication_v2,
    };
    use measurably_keystore::{
        KeyMaterial, MemoryKeyStore, provision_adapter_credential, provision_missing_credentials,
    };

    struct FailingKeyStore(KeyStoreError);

    impl KeyStore for FailingKeyStore {
        fn load(&self, _purpose: SecretPurpose) -> Result<Option<KeyMaterial>, KeyStoreError> {
            Err(self.0)
        }

        fn store(
            &self,
            _purpose: SecretPurpose,
            _material: &KeyMaterial,
        ) -> Result<(), KeyStoreError> {
            Err(self.0)
        }
    }

    fn event() -> PromptEvaluatedEventV1 {
        let value = serde_json::json!({
            "schema_version":"1.0","event_id":"018f47ec-7d2a-4bf8-a7f0-f2b45c7c9101",
            "event_type":"prompt_evaluated","occurred_at":"2026-09-02T14:31:22.184Z",
            "session_ref":"AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
            "source":{"family":"codex","surface":"cli","adapter_id":"dev.measurably.codex-hook",
                "adapter_version":"1.0.0","capture_method":"official_hook","source_version_bucket":"0.136"},
            "context":{"task_profile":"build","task_class":"implementation","session_context":"current_prompt_only",
                "os_family":"linux","architecture":"x86_64"},
            "payload":{"length_bucket":"257_512","token_bucket":"65_128",
                "readiness":{"overall":78,"objective_clarity":86,"context_sufficiency":74,
                    "constraints_authority":82,"acceptance_verification":71,"output_expectation":75,
                    "iteration_leverage":80,"confidence":84},
                "engine_version":"0.2.0-prototype.1","rubric_version":"prototype-1.0.0",
                "policy_version":"observe-1.0.0","fired_rule_ids":["readiness.ready"],"model":null}
        });
        UnrecordedPromptEvaluatedV1::parse_json(value.to_string().as_bytes())
            .unwrap()
            .record(CoreRecordedAt::from_utc_millis("2026-09-02T14:31:22.207Z").unwrap())
            .unwrap()
    }

    #[test]
    fn setup_status_is_explicit_and_non_enabling_on_every_target() {
        for platform in ["macos", "windows", "linux", "unsupported"] {
            let status = setup_status_for(platform, true, true);
            assert_eq!(status.schema_version, SETUP_SCHEMA_VERSION);
            assert_eq!(status.platform, platform);
            assert_eq!(status.release_stage, "source_candidate");
            assert!(!status.automatic_capture_enabled);
            assert!(!status.automatic_send_enabled);
            assert!(!status.trusted_installer_available);
            assert_eq!(status.physical_acceptance, "not_run");
            assert_eq!(status.steps[0].id, "owned_editor");
            assert_eq!(status.steps[0].state, SetupState::Ready);
            assert!(status.companion_mode_enabled);
            assert!(status.companion_tray_available);
            assert!(status.companion_shortcut.is_some() || platform == "unsupported");
            let focused = status
                .steps
                .iter()
                .find(|step| step.id == "focused_field")
                .unwrap();
            assert_eq!(
                focused.state,
                if platform == "macos" {
                    SetupState::ActionRequired
                } else {
                    SetupState::Blocked
                }
            );
        }
    }

    #[test]
    fn setup_status_reports_platform_specific_package_and_service_limits() {
        let macos = setup_status_for("macos", true, true);
        assert_eq!(macos.package_targets, ["app", "dmg"]);
        assert_eq!(macos.steps[1].id, "companion_access");
        assert_eq!(macos.steps[1].state, SetupState::Ready);
        assert_eq!(macos.steps[2].id, "tray_access");
        assert_eq!(macos.steps[2].state, SetupState::Ready);
        assert_eq!(macos.steps[3].state, SetupState::ActionRequired);

        let linux = setup_status_for("linux", false, false);
        assert_eq!(linux.package_targets, ["deb", "rpm", "appimage"]);
        assert!(!linux.companion_tray_available);
        assert_eq!(linux.steps[1].state, SetupState::ActionRequired);
        assert_eq!(linux.steps[2].state, SetupState::ActionRequired);

        let windows = setup_status_for("windows", true, true);
        assert_eq!(windows.package_targets, ["nsis", "msi"]);
        assert_eq!(windows.steps[3].label, "Installation not accepted");
        assert_eq!(windows.steps[3].state, SetupState::Blocked);

        let unsupported = setup_status_for("unsupported", false, false);
        assert!(unsupported.package_targets.is_empty());
        assert_eq!(unsupported.steps[3].state, SetupState::Blocked);
        assert_eq!(unsupported.companion_shortcut, None);
    }

    #[test]
    fn companion_shortcut_is_platform_specific_and_never_implies_capture() {
        assert_eq!(companion_shortcut_label("macos"), Some("Command+Shift+M"));
        assert_eq!(companion_shortcut_label("windows"), Some("Control+Shift+M"));
        assert_eq!(companion_shortcut_label("linux"), Some("Control+Shift+M"));
        assert_eq!(companion_shortcut_label("unsupported"), None);

        let status = setup_status_for("macos", true, true);
        assert!(status.companion_mode_enabled);
        assert!(!status.automatic_capture_enabled);
        assert!(!status.automatic_send_enabled);
    }

    #[test]
    fn missing_desktop_credential_fails_closed_without_querying_transport() {
        let store = MemoryKeyStore::default();
        let snapshot = snapshot_with(&store, |_| {
            panic!("transport must not be touched without a credential")
        });

        assert_eq!(snapshot.schema_version, SNAPSHOT_SCHEMA_VERSION);
        assert_eq!(snapshot.agent.state, ComponentState::Unavailable);
        assert_eq!(snapshot.agent.code, "desktop_credential_missing");
        assert_eq!(snapshot.encrypted_store.state, ComponentState::Unavailable);
        assert_eq!(snapshot.adapters.state, ComponentState::Unavailable);
        assert_eq!(snapshot.network.state, ComponentState::Disabled);
        assert!(snapshot.history.events.is_empty());
        assert!(!snapshot.privacy.content_stored);
        assert!(!snapshot.privacy.content_transmitted);
    }

    #[test]
    fn credential_store_failures_map_to_stable_content_free_states() {
        for (error, code) in [
            (KeyStoreError::Unavailable, "credential_store_unavailable"),
            (KeyStoreError::Locked, "credential_store_locked"),
            (KeyStoreError::Denied, "credential_access_denied"),
            (KeyStoreError::Corrupt, "desktop_credential_corrupt"),
        ] {
            let snapshot = snapshot_with(&FailingKeyStore(error), |_| {
                panic!("transport must not be touched after credential failure")
            });
            assert_eq!(snapshot.agent.code, code);
            assert!(snapshot.history.events.is_empty());
        }
    }

    #[test]
    fn ready_projection_exposes_only_the_closed_display_contract() {
        let value = serde_json::to_value(ready_snapshot(vec![event()]).unwrap()).unwrap();
        assert_eq!(
            value,
            serde_json::json!({
                "schemaVersion": "desktop.snapshot.1",
                "platform": measurably_platform::current_platform_plan().os,
                "agent": {
                    "state": "ready",
                    "code": "local_agent_authenticated",
                    "label": "Connected",
                    "detail": "Authenticated agent-ipc.2 health and history requests succeeded."
                },
                "encryptedStore": {
                    "state": "ready",
                    "code": "encrypted_store_ready",
                    "label": "Ready",
                    "detail": "The local agent reports encrypted derived-event history ready."
                },
                "adapters": {
                    "state": "unavailable",
                    "code": "capture_sources_unverified",
                    "label": "Not verified",
                    "detail": "Agent health does not report whether capture sources are active."
                },
                "network": {
                    "state": "disabled",
                    "code": "network_disabled",
                    "label": "Cloud off",
                    "detail": "History stays local. Optional model calls require explicit loopback-only opt-in."
                },
                "history": {
                    "state": "ready",
                    "limit": 50,
                    "events": [{
                        "eventId": "018f47ec-7d2a-4bf8-a7f0-f2b45c7c9101",
                        "occurredAt": "2026-09-02T14:31:22.184Z",
                        "sourceFamily": "codex",
                        "sourceSurface": "cli",
                        "taskProfile": "build",
                        "readinessOverall": 78,
                        "confidence": 84,
                        "engineVersion": "0.2.0-prototype.1"
                    }]
                },
                "privacy": {
                    "dataClass": "derived_only",
                    "contentStored": false,
                    "contentTransmitted": false
                }
            })
        );
        let encoded = serde_json::to_string(&value).unwrap();
        for prohibited in [
            "prompt",
            "completion",
            "command",
            "fileContents",
            "rawText",
            "sessionRef",
            "firedRuleIds",
        ] {
            assert!(!encoded.contains(prohibited));
        }
    }

    #[test]
    fn ready_projection_can_have_no_derived_activity() {
        let snapshot = ready_snapshot(Vec::new()).unwrap();

        assert_eq!(snapshot.agent.state, ComponentState::Ready);
        assert_eq!(snapshot.history.state, ComponentState::Ready);
        assert!(snapshot.history.events.is_empty());
    }

    #[test]
    fn stable_failure_codes_never_include_underlying_details() {
        let mut failures = vec![
            SnapshotFailure::CredentialMissing,
            SnapshotFailure::CredentialUnavailable,
            SnapshotFailure::CredentialLocked,
            SnapshotFailure::CredentialDenied,
            SnapshotFailure::CredentialCorrupt,
        ];
        failures.push(SnapshotFailure::TransportUnavailable);
        #[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux"))]
        failures.push(SnapshotFailure::ProtocolFailure);
        for failure in failures {
            let encoded = serde_json::to_string(&unavailable_snapshot(failure)).unwrap();
            assert!(encoded.contains(failure.code()));
            for prohibited in ["/Users/", "C:\\\\", "prompt", "socket path", "keyring::"] {
                assert!(!encoded.contains(prohibited));
            }
        }
    }

    #[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux"))]
    #[test]
    fn malformed_or_closed_stream_maps_to_one_protocol_failure_code() {
        struct ClosedStream;
        impl Read for ClosedStream {
            fn read(&mut self, _buffer: &mut [u8]) -> std::io::Result<usize> {
                Ok(0)
            }
        }
        impl Write for ClosedStream {
            fn write(&mut self, buffer: &[u8]) -> std::io::Result<usize> {
                Ok(buffer.len())
            }
            fn flush(&mut self) -> std::io::Result<()> {
                Ok(())
            }
        }

        assert_eq!(
            query_agent_stream(&mut ClosedStream, [0x77; 32]),
            Err(SnapshotFailure::ProtocolFailure)
        );
    }

    #[cfg(any(target_os = "macos", target_os = "linux"))]
    #[test]
    fn injected_stream_completes_authenticated_health_and_bounded_history() {
        use std::{os::unix::net::UnixStream, thread};

        use measurably_ipc::{
            AGENT_IPC_PROTOCOL_VERSION_V2, AdapterRole, AgentCapability, AuthenticationBinding,
            CHALLENGE_TTL_MS, ClientMessageV2, HistoryPage, MAX_FRAME_BYTES, MAX_HISTORY_ITEMS,
            MAX_REQUESTS_PER_CONNECTION, ServerMessageV2, create_server_authentication_proof_v2,
            random_authentication_value, read_client_message_v2, verify_authentication_proof_v2,
            write_server_message_v2,
        };

        let store = MemoryKeyStore::default();
        provision_missing_credentials(&store).unwrap();
        provision_adapter_credential(&store, AdapterIdentity::Desktop).unwrap();
        let mut server_secret = store
            .load(SecretPurpose::AdapterAuthentication(
                AdapterIdentity::Desktop,
            ))
            .unwrap()
            .unwrap()
            .expose(|secret| *secret);
        let (mut client_stream, mut server_stream) = UnixStream::pair().unwrap();
        let server = thread::spawn(move || {
            let ClientMessageV2::Hello {
                protocol_version,
                adapter_id,
                adapter_version,
                client_nonce,
            } = read_client_message_v2(&mut server_stream).unwrap().unwrap()
            else {
                panic!("expected hello")
            };
            assert_eq!(protocol_version, AGENT_IPC_PROTOCOL_VERSION_V2);
            assert_eq!(adapter_id, AdapterIdentity::Desktop.adapter_id());
            assert_eq!(adapter_version, DESKTOP_ADAPTER_VERSION);
            let challenge_id = random_authentication_value().unwrap();
            let challenge = random_authentication_value().unwrap();
            let binding = AuthenticationBinding {
                challenge_id: &challenge_id,
                challenge: &challenge,
                client_nonce: &client_nonce,
                adapter_id: &adapter_id,
                adapter_version: &adapter_version,
            };
            let server_proof =
                create_server_authentication_proof_v2(&server_secret, &binding).unwrap();
            let session_keys = derive_session_encryption_key_v2(&server_secret, &binding).unwrap();
            write_server_message_v2(
                &mut server_stream,
                &ServerMessageV2::Challenge {
                    protocol_version: AGENT_IPC_PROTOCOL_VERSION_V2.to_owned(),
                    challenge_id: challenge_id.clone(),
                    challenge: challenge.clone(),
                    server_proof,
                    expires_in_ms: CHALLENGE_TTL_MS,
                },
            )
            .unwrap();
            let ClientMessageV2::Authenticate {
                protocol_version,
                challenge_id: returned_challenge_id,
                proof,
            } = read_client_message_v2(&mut server_stream).unwrap().unwrap()
            else {
                panic!("expected authentication")
            };
            assert_eq!(protocol_version, AGENT_IPC_PROTOCOL_VERSION_V2);
            assert_eq!(returned_challenge_id, challenge_id);
            verify_authentication_proof_v2(&server_secret, &binding, &proof).unwrap();
            let connection_id = random_authentication_value().unwrap();
            let server_finished =
                create_server_finished_v2(&session_keys, &connection_id, AdapterRole::Desktop)
                    .unwrap();
            write_server_message_v2(
                &mut server_stream,
                &ServerMessageV2::Authenticated {
                    protocol_version: AGENT_IPC_PROTOCOL_VERSION_V2.to_owned(),
                    connection_id: connection_id.clone(),
                    role: AdapterRole::Desktop,
                    capabilities: vec![
                        AgentCapability::Health,
                        AgentCapability::Evaluate,
                        AgentCapability::History,
                    ],
                    max_frame_bytes: MAX_FRAME_BYTES,
                    max_requests_per_connection: MAX_REQUESTS_PER_CONNECTION,
                    max_history_items: MAX_HISTORY_ITEMS,
                    next_sequence: 1,
                    server_finished,
                },
            )
            .unwrap();
            let ClientMessageV2::Health {
                protocol_version,
                connection_id: returned_connection_id,
                sequence,
                authentication,
            } = read_client_message_v2(&mut server_stream).unwrap().unwrap()
            else {
                panic!("expected health")
            };
            assert_eq!(protocol_version, AGENT_IPC_PROTOCOL_VERSION_V2);
            assert_eq!(returned_connection_id, connection_id);
            assert_eq!(sequence, 1);
            verify_client_request_authentication_v2(
                &ClientMessageV2::Health {
                    protocol_version: protocol_version.clone(),
                    connection_id: returned_connection_id.clone(),
                    sequence,
                    authentication,
                },
                &session_keys,
            )
            .unwrap();
            let health =
                ServerMessageV2::authenticated_health(&session_keys, &connection_id, 2).unwrap();
            write_server_message_v2(&mut server_stream, &health).unwrap();
            let ClientMessageV2::History {
                protocol_version,
                connection_id: returned_connection_id,
                sequence,
                limit,
                authentication,
            } = read_client_message_v2(&mut server_stream).unwrap().unwrap()
            else {
                panic!("expected history")
            };
            assert_eq!(protocol_version, AGENT_IPC_PROTOCOL_VERSION_V2);
            assert_eq!(returned_connection_id, connection_id);
            assert_eq!(sequence, 2);
            assert_eq!(limit, HISTORY_LIMIT as u16);
            verify_client_request_authentication_v2(
                &ClientMessageV2::History {
                    protocol_version: protocol_version.clone(),
                    connection_id: returned_connection_id.clone(),
                    sequence,
                    limit,
                    authentication,
                },
                &session_keys,
            )
            .unwrap();
            let history = ServerMessageV2::authenticated_history(
                &session_keys,
                &connection_id,
                3,
                HistoryPage::new(vec![event()]).unwrap(),
            )
            .unwrap();
            write_server_message_v2(&mut server_stream, &history).unwrap();
            server_secret.zeroize();
        });

        let snapshot = snapshot_with(&store, |secret| {
            query_agent_stream(&mut client_stream, *secret)
        });
        server.join().unwrap();
        assert_eq!(snapshot.agent.state, ComponentState::Ready);
        assert_eq!(snapshot.encrypted_store.state, ComponentState::Ready);
        assert_eq!(snapshot.history.state, ComponentState::Ready);
        assert_eq!(snapshot.history.events.len(), 1);
        assert_eq!(snapshot.history.events[0].readiness_overall, 78);
    }
}
