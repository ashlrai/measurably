//! Source-aware client for official Codex and Claude prompt hooks.
//!
//! Each executable target has one compile-time provider role. The closed request
//! envelope contains only provider references and prompt content on bounded stdin;
//! it cannot select credential authority. Output and errors are content-free.

use std::io::{self, Read, Write};

use hmac::{Hmac, Mac};
use measurably_contracts::{
    CaptureMethod, CaptureMethodV1, EventSourceV1, SourceFamily, SourceFamilyV1, SourceSurface,
    SourceSurfaceV1,
};
use measurably_core::{CANONICAL_AES_ENGINE_VERSION_V1, CANONICAL_AES_RUBRIC_VERSION_V1};
use measurably_ipc::{
    AgentIpcV2Client, ErrorCodeV2, EvaluationResponse, IpcError, ServerMessageV2,
    TransientPromptInput, read_server_message_v2, write_encoded_client_request_v2,
};
use measurably_keystore::{AdapterIdentity, OsKeyStore};
#[cfg(any(target_os = "windows", target_os = "linux"))]
use measurably_keystore::{KeyStore, SecretPurpose};
use serde::Deserialize;
use serde_json::{Value, json};
use sha2::Sha256;
use zeroize::Zeroize;

type HmacSha256 = Hmac<Sha256>;

const HOOK_CLIENT_PROTOCOL_VERSION: &str = "hook-client.1";
const ADAPTER_VERSION: &str = env!("CARGO_PKG_VERSION");
// Mirrors the Node bridge cap and accommodates worst-case JSON escaping for a
// prompt that is still within the canonical 10,000-byte content limit.
const MAX_STDIN_BYTES: u64 = 64 * 1024;
const MAX_REFERENCE_BYTES: usize = 128;
const EVENT_ID_DOMAIN: &[u8] = b"measurably.hook-event-id.v1";

pub(super) fn main_for_source(source: HookSource) {
    #[cfg(target_os = "macos")]
    if std::env::args_os().count() == 2
        && std::env::args_os().nth(1).as_deref()
            == Some(std::ffi::OsStr::new(
                measurably_keystore::macos_enrollment::INTERNAL_ARGUMENT,
            ))
    {
        std::process::exit(if run_internal_enrollment(source).is_ok() {
            0
        } else {
            1
        });
    }
    if std::env::args_os().len() != 1 {
        exit_with_error(HookClientError::InvalidArguments);
    }
    match run_live(&mut io::stdin(), source) {
        Ok(receipt) => println!("{receipt}"),
        Err(error) => exit_with_error(error),
    }
}

#[cfg(target_os = "macos")]
fn run_internal_enrollment(source: HookSource) -> Result<(), ()> {
    use std::{os::fd::FromRawFd, time::Duration};

    let _interaction_lock = OsKeyStore::disable_keychain_user_interaction().map_err(|_| ())?;
    let mut stream = unsafe {
        std::os::unix::net::UnixStream::from_raw_fd(
            measurably_keystore::macos_enrollment::INHERITED_FD,
        )
    };
    let timeout = Some(Duration::from_secs(10));
    stream.set_read_timeout(timeout).map_err(|_| ())?;
    stream.set_write_timeout(timeout).map_err(|_| ())?;
    measurably_keystore::macos_enrollment::enroll_child(&mut stream, source.adapter_identity())
        .map_err(|_| ())
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
// Each wrapper intentionally constructs only its own variant; the shared
// module keeps both implementations identical without runtime role selection.
#[allow(dead_code)]
pub(super) enum HookSource {
    Codex,
    Claude,
}

impl HookSource {
    const fn adapter_identity(self) -> AdapterIdentity {
        match self {
            Self::Codex => AdapterIdentity::CodexHook,
            Self::Claude => AdapterIdentity::ClaudeHook,
        }
    }

    const fn source_family(self) -> SourceFamily {
        match self {
            Self::Codex => SourceFamily::Codex,
            Self::Claude => SourceFamily::Claude,
        }
    }

    const fn label(self) -> &'static str {
        match self {
            Self::Codex => "codex",
            Self::Claude => "claude",
        }
    }

    fn binding(self) -> Value {
        json!({
            "adapter_id": self.adapter_identity().adapter_id(),
            "adapter_version": ADAPTER_VERSION,
            "family": self.label(),
            "surface": "cli",
            "capture_method": "official_hook",
        })
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct HookEnvelope {
    protocol_version: String,
    invocation_ref: String,
    session_id: Option<String>,
    occurred_at_ms: u64,
    prompt: String,
}

impl Drop for HookEnvelope {
    fn drop(&mut self) {
        self.protocol_version.zeroize();
        self.invocation_ref.zeroize();
        if let Some(value) = &mut self.session_id {
            value.zeroize();
        }
        self.prompt.zeroize();
    }
}

struct ValidatedHookInput {
    source: HookSource,
    invocation_ref: String,
    session_id: Option<String>,
    occurred_at_ms: u64,
    prompt: String,
}

impl Drop for ValidatedHookInput {
    fn drop(&mut self) {
        self.invocation_ref.zeroize();
        if let Some(value) = &mut self.session_id {
            value.zeroize();
        }
        self.prompt.zeroize();
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum HookClientError {
    InvalidArguments,
    InvalidInput,
    PayloadTooLarge,
    CredentialUnavailable,
    AgentUnavailable,
    AuthenticationFailed,
    IdempotencyConflict,
    ProtocolError,
    InternalError,
}

impl HookClientError {
    const fn code(self) -> &'static str {
        match self {
            Self::InvalidArguments => "invalid_arguments",
            Self::InvalidInput => "invalid_input",
            Self::PayloadTooLarge => "payload_too_large",
            Self::CredentialUnavailable => "credential_unavailable",
            Self::AgentUnavailable => "agent_unavailable",
            Self::AuthenticationFailed => "authentication_failed",
            Self::IdempotencyConflict => "idempotency_conflict",
            Self::ProtocolError => "protocol_error",
            Self::InternalError => "internal_error",
        }
    }
}

fn exit_with_error(error: HookClientError) -> ! {
    eprintln!("{}", json!({"status":"error", "code":error.code()}));
    std::process::exit(match error {
        HookClientError::InvalidArguments | HookClientError::InvalidInput => 2,
        HookClientError::PayloadTooLarge => 3,
        _ => 1,
    });
}

#[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux"))]
fn run_live(reader: &mut impl Read, source: HookSource) -> Result<Value, HookClientError> {
    let input = read_input(reader, source)?;
    let source = input.source;
    let identity = source.adapter_identity();
    let key_store = OsKeyStore::new();
    #[cfg(target_os = "macos")]
    let _interaction_lock = OsKeyStore::disable_keychain_user_interaction()
        .map_err(|_| HookClientError::CredentialUnavailable)?;
    #[cfg(target_os = "macos")]
    let key = {
        let executable =
            std::env::current_exe().map_err(|_| HookClientError::CredentialUnavailable)?;
        let artifact = measurably_keystore::trusted_executable_artifact(&executable)
            .map_err(|_| HookClientError::CredentialUnavailable)?;
        key_store
            .load_client_adapter_credential(identity, artifact.sha256())
            .map_err(|_| HookClientError::CredentialUnavailable)?
            .ok_or(HookClientError::CredentialUnavailable)?
    };
    #[cfg(not(target_os = "macos"))]
    let key = key_store
        .load(SecretPurpose::AdapterAuthentication(identity))
        .map_err(|_| HookClientError::CredentialUnavailable)?
        .ok_or(HookClientError::CredentialUnavailable)?;
    let mut stream = connect_live_agent(&key_store)?;
    let (event_id, mut client) = key.expose(|secret| {
        let event_id = derive_event_id(secret, source, &input.invocation_ref)?;
        let client = authenticate(&mut stream, identity.adapter_id(), *secret)?;
        Ok::<_, HookClientError>((event_id, client))
    })?;
    run_evaluate(&mut stream, &mut client, event_id, input)
}

#[cfg(any(target_os = "macos", target_os = "linux"))]
fn connect_live_agent(
    _key_store: &OsKeyStore,
) -> Result<measurably_platform::local_ipc::VerifiedLocalStream, HookClientError> {
    measurably_platform::local_ipc::connect_default().map_err(|_| HookClientError::AgentUnavailable)
}

#[cfg(target_os = "windows")]
fn connect_live_agent(
    key_store: &OsKeyStore,
) -> Result<measurably_platform::local_ipc::VerifiedLocalStream, HookClientError> {
    let endpoint = key_store
        .load(SecretPurpose::IpcEndpointCapability)
        .map_err(|_| HookClientError::CredentialUnavailable)?
        .ok_or(HookClientError::AgentUnavailable)?;
    endpoint
        .expose(measurably_platform::local_ipc::connect_default)
        .map_err(|_| HookClientError::AgentUnavailable)
}

#[cfg(not(any(target_os = "macos", target_os = "windows", target_os = "linux")))]
fn run_live(reader: &mut impl Read, source: HookSource) -> Result<Value, HookClientError> {
    let _ = read_input(reader, source)?;
    Err(HookClientError::AgentUnavailable)
}

fn read_input(
    reader: &mut impl Read,
    source: HookSource,
) -> Result<ValidatedHookInput, HookClientError> {
    let mut bytes = Vec::new();
    if reader
        .take(MAX_STDIN_BYTES + 1)
        .read_to_end(&mut bytes)
        .is_err()
    {
        bytes.zeroize();
        return Err(HookClientError::InvalidInput);
    }
    if bytes.len() as u64 > MAX_STDIN_BYTES {
        bytes.zeroize();
        return Err(HookClientError::PayloadTooLarge);
    }
    let envelope: HookEnvelope = serde_json::from_slice(&bytes).map_err(|_| {
        bytes.zeroize();
        HookClientError::InvalidInput
    })?;
    bytes.zeroize();
    validate_envelope(envelope, source)
}

fn validate_envelope(
    mut envelope: HookEnvelope,
    source: HookSource,
) -> Result<ValidatedHookInput, HookClientError> {
    if envelope.protocol_version != HOOK_CLIENT_PROTOCOL_VERSION || envelope.occurred_at_ms == 0 {
        return Err(HookClientError::InvalidInput);
    }
    if !is_reference(&envelope.invocation_ref) {
        return Err(HookClientError::InvalidInput);
    }
    let invocation_ref = std::mem::take(&mut envelope.invocation_ref);
    if envelope
        .session_id
        .as_deref()
        .is_some_and(|value| !is_reference(value))
    {
        return Err(HookClientError::InvalidInput);
    }
    if envelope.prompt.trim().is_empty()
        || envelope.prompt.len() > measurably_contracts::MAX_PROMPT_BYTES
    {
        return Err(HookClientError::InvalidInput);
    }
    Ok(ValidatedHookInput {
        source,
        invocation_ref,
        session_id: envelope.session_id.take(),
        occurred_at_ms: envelope.occurred_at_ms,
        prompt: std::mem::take(&mut envelope.prompt),
    })
}

fn is_reference(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= MAX_REFERENCE_BYTES
        && value.bytes().enumerate().all(|(index, byte)| {
            byte.is_ascii_alphanumeric() || (index > 0 && matches!(byte, b'.' | b'_' | b':' | b'-'))
        })
}

fn derive_event_id(
    secret: &[u8; 32],
    source: HookSource,
    invocation_ref: &str,
) -> Result<String, HookClientError> {
    let mut mac = HmacSha256::new_from_slice(secret).map_err(|_| HookClientError::InternalError)?;
    for value in [
        EVENT_ID_DOMAIN,
        source.adapter_identity().adapter_id().as_bytes(),
        source.label().as_bytes(),
        invocation_ref.as_bytes(),
    ] {
        mac.update(&(value.len() as u64).to_be_bytes());
        mac.update(value);
    }
    let mut bytes = mac.finalize().into_bytes();
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    Ok(format!(
        "{:02x}{:02x}{:02x}{:02x}-{:02x}{:02x}-{:02x}{:02x}-{:02x}{:02x}-{:02x}{:02x}{:02x}{:02x}{:02x}{:02x}",
        bytes[0],
        bytes[1],
        bytes[2],
        bytes[3],
        bytes[4],
        bytes[5],
        bytes[6],
        bytes[7],
        bytes[8],
        bytes[9],
        bytes[10],
        bytes[11],
        bytes[12],
        bytes[13],
        bytes[14],
        bytes[15]
    ))
}

fn authenticate(
    stream: &mut (impl Read + Write),
    adapter_id: &str,
    secret: [u8; 32],
) -> Result<AgentIpcV2Client, HookClientError> {
    let mut client =
        AgentIpcV2Client::new(adapter_id, ADAPTER_VERSION, secret).map_err(map_ipc_error)?;
    let hello = client.begin_handshake().map_err(map_ipc_error)?;
    write_encoded_client_request_v2(stream, hello).map_err(map_ipc_error)?;
    let challenge = read_required_response(stream)?;
    let authentication = client.accept_challenge(challenge).map_err(map_ipc_error)?;
    write_encoded_client_request_v2(stream, authentication).map_err(map_ipc_error)?;
    let authenticated = read_required_response(stream)?;
    client
        .accept_authenticated(authenticated)
        .map_err(map_ipc_error)?;
    Ok(client)
}

fn run_evaluate(
    stream: &mut (impl Read + Write),
    client: &mut AgentIpcV2Client,
    event_id: String,
    mut hook_input: ValidatedHookInput,
) -> Result<Value, HookClientError> {
    let source = hook_input.source;
    let input = TransientPromptInput::new(
        event_id,
        hook_input.occurred_at_ms,
        source.source_family(),
        SourceSurface::Cli,
        source.adapter_identity().adapter_id(),
        ADAPTER_VERSION,
        CaptureMethod::OfficialHook,
        hook_input.session_id.take(),
        std::mem::take(&mut hook_input.prompt),
    )
    .map_err(map_ipc_error)?;
    let request = client.evaluate_request(input).map_err(map_ipc_error)?;
    write_encoded_client_request_v2(stream, request).map_err(map_ipc_error)?;
    let response = read_required_response(stream)?;
    let (status, result) = match client.accept_evaluation(response).map_err(map_ipc_error)? {
        EvaluationResponse::Recorded(result) => ("recorded", result),
        EvaluationResponse::DuplicateAccepted(result) => ("duplicate_accepted", result),
    };
    if !source_binding_matches_event(source, result.event().source()) {
        return Err(HookClientError::ProtocolError);
    }
    if result.event().engine_version() != CANONICAL_AES_ENGINE_VERSION_V1
        || result.event().rubric_version() != CANONICAL_AES_RUBRIC_VERSION_V1
    {
        return Err(HookClientError::ProtocolError);
    }
    Ok(json!({
        "status": status,
        "event_id": result.event().event_id(),
        "overall": result.coaching().overall,
        "reason_ids": result.coaching().reason_ids,
        "recommendation_template_ids": result.coaching().recommendation_template_ids,
        "engine_version": result.event().engine_version(),
        "rubric_version": result.event().rubric_version(),
        "source": source.binding(),
    }))
}

fn source_binding_matches_event(source: HookSource, event_source: &EventSourceV1) -> bool {
    let expected_family = match source {
        HookSource::Codex => SourceFamilyV1::Codex,
        HookSource::Claude => SourceFamilyV1::Claude,
    };
    event_source.family == expected_family
        && event_source.surface == SourceSurfaceV1::Cli
        && event_source.adapter_id == source.adapter_identity().adapter_id()
        && event_source.adapter_version == ADAPTER_VERSION
        && event_source.capture_method == CaptureMethodV1::OfficialHook
}

fn read_required_response(
    stream: &mut (impl Read + Write),
) -> Result<ServerMessageV2, HookClientError> {
    read_server_message_v2(stream)
        .map_err(map_ipc_error)?
        .ok_or(HookClientError::AgentUnavailable)
}

fn map_ipc_error(error: IpcError) -> HookClientError {
    match error {
        IpcError::PayloadTooLarge => HookClientError::PayloadTooLarge,
        IpcError::InvalidAdapterIdentity | IpcError::InvalidFrame => HookClientError::InvalidInput,
        IpcError::InvalidAuthentication
        | IpcError::ServerAuthenticationFailed
        | IpcError::ServerRejectedV2(
            ErrorCodeV2::UnauthenticatedAdapter
            | ErrorCodeV2::HandshakeFailed
            | ErrorCodeV2::ChallengeExpired,
        ) => HookClientError::AuthenticationFailed,
        IpcError::ServerRejectedV2(ErrorCodeV2::CoreUnavailable) => {
            HookClientError::AgentUnavailable
        }
        IpcError::ServerRejectedV2(ErrorCodeV2::PayloadTooLarge) => {
            HookClientError::PayloadTooLarge
        }
        IpcError::ServerRejectedV2(ErrorCodeV2::IdempotencyConflict) => {
            HookClientError::IdempotencyConflict
        }
        IpcError::RandomnessUnavailable => HookClientError::InternalError,
        _ => HookClientError::ProtocolError,
    }
}

#[cfg(test)]
mod tests {
    use std::io::Cursor;

    use super::*;

    const SECRET: [u8; 32] = [7; 32];

    fn envelope(reference: &str, occurred_at_ms: u64) -> String {
        json!({
            "protocol_version":HOOK_CLIENT_PROTOCOL_VERSION,
            "invocation_ref":reference,
            "session_id":"source-session-1",
            "occurred_at_ms":occurred_at_ms,
            "prompt":"private prompt that must remain transient"
        })
        .to_string()
    }

    #[test]
    fn closed_envelope_accepts_exact_provider_reference_and_rejects_wrong_role_shape() {
        let codex = read_input(
            &mut Cursor::new(envelope("codex-turn-1", 1_700_000_000_000)),
            HookSource::Codex,
        )
        .unwrap();
        assert_eq!(codex.source, HookSource::Codex);
        assert_eq!(codex.invocation_ref, "codex-turn-1");

        let wrong = json!({
            "protocol_version":HOOK_CLIENT_PROTOCOL_VERSION,
            "source":"claude",
            "invocation_ref":"provider-ref",
            "session_id":null,
            "occurred_at_ms":1_700_000_000_000_u64,
            "prompt":"private"
        })
        .to_string();
        assert_eq!(
            read_input(&mut Cursor::new(wrong), HookSource::Codex).err(),
            Some(HookClientError::InvalidInput)
        );
    }

    #[test]
    fn retry_event_id_is_stable_and_never_prompt_derived() {
        let first = derive_event_id(&SECRET, HookSource::Codex, "stable-turn-1").unwrap();
        let retry = derive_event_id(&SECRET, HookSource::Codex, "stable-turn-1").unwrap();
        let another_ref = derive_event_id(&SECRET, HookSource::Codex, "stable-turn-2").unwrap();
        assert_eq!(first, retry);
        assert_ne!(first, another_ref);
        assert_eq!(&first[14..15], "4");
        assert!(matches!(&first[19..20], "8" | "9" | "a" | "b"));
        assert!(!first.contains("private"));
    }

    #[test]
    fn role_and_source_are_domain_separated() {
        let codex = derive_event_id(&SECRET, HookSource::Codex, "same-ref").unwrap();
        let claude = derive_event_id(&SECRET, HookSource::Claude, "same-ref").unwrap();
        let other_secret = derive_event_id(&[8; 32], HookSource::Codex, "same-ref").unwrap();
        assert_ne!(codex, claude);
        assert_ne!(codex, other_secret);
    }

    #[test]
    fn built_input_has_exact_official_hook_tuple_and_rejects_wrong_role() {
        for source in [HookSource::Codex, HookSource::Claude] {
            let mut hook_input = read_input(
                &mut Cursor::new(envelope("provider-ref-1", 1_700_000_000_000)),
                source,
            )
            .unwrap();
            let event_id = derive_event_id(&SECRET, source, &hook_input.invocation_ref).unwrap();
            let input = TransientPromptInput::new(
                event_id,
                hook_input.occurred_at_ms,
                source.source_family(),
                SourceSurface::Cli,
                source.adapter_identity().adapter_id(),
                ADAPTER_VERSION,
                CaptureMethod::OfficialHook,
                hook_input.session_id.take(),
                std::mem::take(&mut hook_input.prompt),
            )
            .unwrap();

            assert!(
                input
                    .validate_for_adapter(source.adapter_identity().adapter_id(), ADAPTER_VERSION)
                    .is_ok()
            );
            let wrong_identity = match source {
                HookSource::Codex => AdapterIdentity::ClaudeHook,
                HookSource::Claude => AdapterIdentity::CodexHook,
            };
            assert!(
                input
                    .validate_for_adapter(wrong_identity.adapter_id(), ADAPTER_VERSION)
                    .is_err()
            );
            input.with_contract(|contract| {
                assert_eq!(contract.source.family, source.source_family());
                assert_eq!(contract.source.surface, SourceSurface::Cli);
                assert_eq!(contract.source.capture_method, CaptureMethod::OfficialHook);
                assert_eq!(contract.session_ref.as_deref(), Some("source-session-1"));
            });
        }
    }

    #[test]
    fn retry_event_id_is_stable_when_local_occurrence_time_changes() {
        let first = read_input(
            &mut Cursor::new(envelope("stable-prompt-1", 1_700_000_000_000)),
            HookSource::Claude,
        )
        .unwrap();
        let retry = read_input(
            &mut Cursor::new(envelope("stable-prompt-1", 1_700_000_000_001)),
            HookSource::Claude,
        )
        .unwrap();
        assert_eq!(
            derive_event_id(&SECRET, first.source, &first.invocation_ref).unwrap(),
            derive_event_id(&SECRET, retry.source, &retry.invocation_ref).unwrap()
        );
        assert_ne!(first.occurred_at_ms, retry.occurred_at_ms);
    }

    #[test]
    fn receipt_source_binding_is_exact_and_never_uses_cli_role() {
        assert_eq!(
            HookSource::Codex.binding(),
            json!({
                "adapter_id":"dev.measurably.codex-hook",
                "adapter_version":ADAPTER_VERSION,
                "family":"codex",
                "surface":"cli",
                "capture_method":"official_hook"
            })
        );
        assert_eq!(
            HookSource::Claude.binding(),
            json!({
                "adapter_id":"dev.measurably.claude-hook",
                "adapter_version":ADAPTER_VERSION,
                "family":"claude",
                "surface":"cli",
                "capture_method":"official_hook"
            })
        );
        assert!(
            !HookSource::Codex
                .binding()
                .to_string()
                .contains("dev.measurably.cli\"")
        );
        assert!(
            !HookSource::Claude
                .binding()
                .to_string()
                .contains("dev.measurably.cli\"")
        );
    }

    #[test]
    fn receipt_binding_must_match_the_authenticated_event_source() {
        let codex = EventSourceV1 {
            family: SourceFamilyV1::Codex,
            surface: SourceSurfaceV1::Cli,
            adapter_id: "dev.measurably.codex-hook".to_owned(),
            adapter_version: ADAPTER_VERSION.to_owned(),
            capture_method: CaptureMethodV1::OfficialHook,
            source_version_bucket: "0.1".to_owned(),
        };
        assert!(source_binding_matches_event(HookSource::Codex, &codex));
        assert!(!source_binding_matches_event(HookSource::Claude, &codex));

        let mut wrong_capture = codex;
        wrong_capture.capture_method = CaptureMethodV1::CliExplicit;
        assert!(!source_binding_matches_event(
            HookSource::Codex,
            &wrong_capture
        ));
    }

    #[test]
    fn rejects_unknown_fields_and_bounded_input_overflow() {
        let with_extra = json!({
            "protocol_version":HOOK_CLIENT_PROTOCOL_VERSION,
            "invocation_ref":"prompt-1",
            "session_id":null,
            "occurred_at_ms":1_700_000_000_000_u64,
            "prompt":"private",
            "transcript_path":"/private/transcript"
        })
        .to_string();
        assert_eq!(
            read_input(&mut Cursor::new(with_extra), HookSource::Claude).err(),
            Some(HookClientError::InvalidInput)
        );
        assert_eq!(
            read_input(
                &mut Cursor::new(vec![b'x'; MAX_STDIN_BYTES as usize + 1]),
                HookSource::Claude,
            )
            .err(),
            Some(HookClientError::PayloadTooLarge)
        );
    }

    #[test]
    fn accepts_worst_case_json_escaping_at_the_prompt_limit() {
        let encoded = json!({
            "protocol_version":HOOK_CLIENT_PROTOCOL_VERSION,
            "invocation_ref":"escaped-boundary-turn",
            "session_id":null,
            "occurred_at_ms":1_700_000_000_000_u64,
            "prompt":"\0".repeat(measurably_contracts::MAX_PROMPT_BYTES)
        })
        .to_string();
        assert!(encoded.len() > 12 * 1024);
        assert!(encoded.len() <= MAX_STDIN_BYTES as usize);

        let parsed = read_input(&mut Cursor::new(encoded), HookSource::Codex).unwrap();
        assert_eq!(parsed.prompt.len(), measurably_contracts::MAX_PROMPT_BYTES);
    }

    #[test]
    fn errors_are_closed_and_content_free() {
        for error in [
            HookClientError::InvalidArguments,
            HookClientError::InvalidInput,
            HookClientError::PayloadTooLarge,
            HookClientError::CredentialUnavailable,
            HookClientError::AgentUnavailable,
            HookClientError::AuthenticationFailed,
            HookClientError::IdempotencyConflict,
            HookClientError::ProtocolError,
            HookClientError::InternalError,
        ] {
            let rendered = json!({"status":"error", "code":error.code()}).to_string();
            assert!(!rendered.contains("private"));
            assert!(!rendered.contains("prompt"));
            assert!(!rendered.contains("session"));
        }
    }
}
