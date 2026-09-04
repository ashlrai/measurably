//! Explicit local CLI client for the authenticated Measurably agent.
//!
//! `coach` reads prompt bytes only from bounded stdin. Prompt content is never
//! accepted in argv and never appears in output or stable errors.

#[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux", test))]
use std::io::Write;
use std::io::{self, Read};

#[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux", test))]
use measurably_contracts::{CaptureMethod, MAX_PROMPT_BYTES, SourceFamily, SourceSurface};
use measurably_core::{
    ProcessOutcome, PromptProcessor, PrototypeRulesScorer, ephemeral_install_secret,
};
#[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux", test))]
use measurably_ipc::{
    AGENT_IPC_PROTOCOL_VERSION_V2, AgentIpcV2Client, ComponentStatus, ErrorCodeV2,
    EvaluationResponse, IpcError, ServerMessageV2, TransientPromptInput, read_server_message_v2,
    write_encoded_client_request_v2,
};
#[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux"))]
use measurably_keystore::{AdapterIdentity, OsKeyStore};
#[cfg(any(target_os = "windows", target_os = "linux"))]
use measurably_keystore::{KeyStore, SecretPurpose};
use serde_json::{Value, json};
use zeroize::Zeroizing;

#[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux", test))]
const CLI_ADAPTER_ID: &str = "dev.measurably.cli";
#[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux", test))]
const CLI_ADAPTER_VERSION: &str = env!("CARGO_PKG_VERSION");
const DEV_MAX_STDIN_BYTES: u64 = 65_536;

fn main() {
    let arguments = std::env::args().skip(1).collect::<Vec<_>>();
    #[cfg(target_os = "macos")]
    if arguments.as_slice() == [measurably_keystore::macos_enrollment::INTERNAL_ARGUMENT] {
        std::process::exit(if run_internal_enrollment().is_ok() {
            0
        } else {
            1
        });
    }
    let command = match parse_command(&arguments) {
        Ok(command) => command,
        Err(error) => exit_with_error(error),
    };

    let result = match command {
        Command::AgentHealth => run_live_agent_health(),
        Command::Coach {
            event_id,
            occurred_at_ms,
        } => run_live_coach(event_id, occurred_at_ms),
        Command::DevHealth => Ok(json!({
            "status": "dev_phase0",
            "planned_capabilities": measurably_platform::current_platform_plan(),
            "implemented_transport": "explicit_dev_stdin",
            "network": "disabled"
        })),
        Command::DevIngest => run_dev_ingest(),
        Command::Help => {
            print_help();
            return;
        }
    };

    match result {
        Ok(output) => println!("{output}"),
        Err(error) => exit_with_error(error),
    }
}

#[cfg(target_os = "macos")]
fn run_internal_enrollment() -> Result<(), ()> {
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
    measurably_keystore::macos_enrollment::enroll_child(&mut stream, AdapterIdentity::Cli)
        .map_err(|_| ())
}

#[derive(Debug, PartialEq, Eq)]
enum Command {
    AgentHealth,
    Coach {
        event_id: String,
        occurred_at_ms: u64,
    },
    DevHealth,
    DevIngest,
    Help,
}

fn parse_command(arguments: &[String]) -> Result<Command, CliErrorCode> {
    let Some(command) = arguments.first().map(String::as_str) else {
        return Ok(Command::Help);
    };
    match command {
        "agent-health" if arguments.len() == 1 => Ok(Command::AgentHealth),
        "coach" => parse_coach_command(&arguments[1..]),
        "dev-health" if arguments.len() == 1 => Ok(Command::DevHealth),
        "dev-ingest" if arguments.len() == 1 => Ok(Command::DevIngest),
        "help" | "--help" | "-h" if arguments.len() == 1 => Ok(Command::Help),
        _ => Err(CliErrorCode::InvalidArguments),
    }
}

fn parse_coach_command(arguments: &[String]) -> Result<Command, CliErrorCode> {
    let mut event_id = None;
    let mut occurred_at_ms = None;
    let mut index = 0;
    while index < arguments.len() {
        let value = arguments
            .get(index + 1)
            .ok_or(CliErrorCode::InvalidArguments)?;
        match arguments[index].as_str() {
            "--event-id" if event_id.is_none() && is_uuid_v4(value) => {
                event_id = Some(value.clone())
            }
            "--occurred-at-ms" if occurred_at_ms.is_none() => {
                occurred_at_ms = Some(
                    value
                        .parse::<u64>()
                        .ok()
                        .filter(|value| *value > 0)
                        .ok_or(CliErrorCode::InvalidArguments)?,
                );
            }
            _ => return Err(CliErrorCode::InvalidArguments),
        }
        index += 2;
    }
    Ok(Command::Coach {
        event_id: event_id.ok_or(CliErrorCode::InvalidArguments)?,
        occurred_at_ms: occurred_at_ms.ok_or(CliErrorCode::InvalidArguments)?,
    })
}

fn is_uuid_v4(value: &str) -> bool {
    value.len() == 36
        && value.bytes().enumerate().all(|(index, byte)| match index {
            8 | 13 | 18 | 23 => byte == b'-',
            14 => byte == b'4',
            19 => matches!(byte, b'8' | b'9' | b'a' | b'b'),
            _ => byte.is_ascii_hexdigit() && !byte.is_ascii_uppercase(),
        })
}

/// Closed cross-platform error registry. Some variants are constructed only on
/// the operating systems where the corresponding transport is compiled.
#[allow(dead_code)]
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum CliErrorCode {
    InvalidArguments,
    InvalidInput,
    PayloadTooLarge,
    CredentialUnavailable,
    AgentUnavailable,
    AuthenticationFailed,
    IdempotencyConflict,
    ProtocolError,
    UnsupportedPlatform,
    InternalError,
}

impl CliErrorCode {
    const fn as_str(self) -> &'static str {
        match self {
            Self::InvalidArguments => "invalid_arguments",
            Self::InvalidInput => "invalid_input",
            Self::PayloadTooLarge => "payload_too_large",
            Self::CredentialUnavailable => "credential_unavailable",
            Self::AgentUnavailable => "agent_unavailable",
            Self::AuthenticationFailed => "authentication_failed",
            Self::IdempotencyConflict => "idempotency_conflict",
            Self::ProtocolError => "protocol_error",
            Self::UnsupportedPlatform => "unsupported_platform",
            Self::InternalError => "internal_error",
        }
    }
}

fn exit_with_error(error: CliErrorCode) -> ! {
    eprintln!("{}", error_output(error));
    std::process::exit(match error {
        CliErrorCode::InvalidArguments | CliErrorCode::InvalidInput => 2,
        CliErrorCode::PayloadTooLarge => 3,
        _ => 1,
    });
}

fn error_output(error: CliErrorCode) -> Value {
    json!({"status":"error", "code": error.as_str()})
}

fn print_help() {
    println!(
        "Measurably local CLI\n\nCommands:\n  agent-health\n  coach --event-id <uuid> --occurred-at-ms <ms> < prompt.txt\n  dev-health\n  dev-ingest < transient.json  # prototype-only; bypasses the agent"
    );
}

#[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux"))]
fn run_live_agent_health() -> Result<Value, CliErrorCode> {
    let mut stream = connect_live_agent()?;
    let mut client = authenticate_live_client(&mut stream)?;
    run_agent_health_over_stream(&mut stream, &mut client)
}

#[cfg(not(any(target_os = "macos", target_os = "windows", target_os = "linux")))]
fn run_live_agent_health() -> Result<Value, CliErrorCode> {
    Err(CliErrorCode::UnsupportedPlatform)
}

#[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux"))]
fn run_live_coach(event_id: String, occurred_at_ms: u64) -> Result<Value, CliErrorCode> {
    let mut stream = connect_live_agent()?;
    let mut client = authenticate_live_client(&mut stream)?;
    let prompt = read_bounded_prompt(&mut io::stdin())?;
    run_coach_over_stream(&mut stream, &mut client, event_id, occurred_at_ms, prompt)
}

#[cfg(any(target_os = "macos", target_os = "linux"))]
fn connect_live_agent() -> Result<measurably_platform::local_ipc::VerifiedLocalStream, CliErrorCode>
{
    measurably_platform::local_ipc::connect_default().map_err(|_| CliErrorCode::AgentUnavailable)
}

#[cfg(target_os = "windows")]
fn connect_live_agent() -> Result<measurably_platform::local_ipc::VerifiedLocalStream, CliErrorCode>
{
    let key_store = OsKeyStore::new();
    let endpoint = key_store
        .load(SecretPurpose::IpcEndpointCapability)
        .map_err(|_| CliErrorCode::CredentialUnavailable)?
        .ok_or(CliErrorCode::AgentUnavailable)?;
    endpoint
        .expose(measurably_platform::local_ipc::connect_default)
        .map_err(|_| CliErrorCode::AgentUnavailable)
}

#[cfg(not(any(target_os = "macos", target_os = "windows", target_os = "linux")))]
fn run_live_coach(_event_id: String, _occurred_at_ms: u64) -> Result<Value, CliErrorCode> {
    Err(CliErrorCode::UnsupportedPlatform)
}

#[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux"))]
fn authenticate_live_client(
    stream: &mut (impl Read + Write),
) -> Result<AgentIpcV2Client, CliErrorCode> {
    let key_store = OsKeyStore::new();
    #[cfg(target_os = "macos")]
    let _interaction_lock = OsKeyStore::disable_keychain_user_interaction()
        .map_err(|_| CliErrorCode::CredentialUnavailable)?;
    #[cfg(target_os = "macos")]
    let key = {
        let executable =
            std::env::current_exe().map_err(|_| CliErrorCode::CredentialUnavailable)?;
        let artifact = measurably_keystore::trusted_executable_artifact(&executable)
            .map_err(|_| CliErrorCode::CredentialUnavailable)?;
        key_store
            .load_client_adapter_credential(AdapterIdentity::Cli, artifact.sha256())
            .map_err(|_| CliErrorCode::CredentialUnavailable)?
            .ok_or(CliErrorCode::CredentialUnavailable)?
    };
    #[cfg(not(target_os = "macos"))]
    let key = key_store
        .load(SecretPurpose::AdapterAuthentication(AdapterIdentity::Cli))
        .map_err(|_| CliErrorCode::CredentialUnavailable)?
        .ok_or(CliErrorCode::CredentialUnavailable)?;
    key.expose(|secret| authenticate_over_stream(stream, *secret))
}

#[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux", test))]
fn authenticate_over_stream(
    stream: &mut (impl Read + Write),
    secret: [u8; 32],
) -> Result<AgentIpcV2Client, CliErrorCode> {
    let mut client = AgentIpcV2Client::new(CLI_ADAPTER_ID, CLI_ADAPTER_VERSION, secret)
        .map_err(map_ipc_error)?;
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

#[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux", test))]
fn run_agent_health_over_stream(
    stream: &mut (impl Read + Write),
    client: &mut AgentIpcV2Client,
) -> Result<Value, CliErrorCode> {
    let request = client.health_request().map_err(map_ipc_error)?;
    write_encoded_client_request_v2(stream, request).map_err(map_ipc_error)?;
    let response = read_required_response(stream)?;
    client.accept_health(response).map_err(map_ipc_error)?;
    Ok(json!({
        "status":"ready",
        "protocol_version":AGENT_IPC_PROTOCOL_VERSION_V2,
        "encrypted_store":ComponentStatus::Ready,
        "adapter_authentication":ComponentStatus::Ready
    }))
}

#[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux", test))]
fn run_coach_over_stream(
    stream: &mut (impl Read + Write),
    client: &mut AgentIpcV2Client,
    event_id: String,
    occurred_at_ms: u64,
    prompt: String,
) -> Result<Value, CliErrorCode> {
    let input = TransientPromptInput::new(
        event_id,
        occurred_at_ms,
        SourceFamily::Measurably,
        SourceSurface::Cli,
        CLI_ADAPTER_ID,
        CLI_ADAPTER_VERSION,
        CaptureMethod::CliExplicit,
        None,
        prompt,
    )
    .map_err(map_ipc_error)?;
    let request = client.evaluate_request(input).map_err(map_ipc_error)?;
    write_encoded_client_request_v2(stream, request).map_err(map_ipc_error)?;
    let response = read_required_response(stream)?;
    match client.accept_evaluation(response).map_err(map_ipc_error)? {
        EvaluationResponse::Recorded(result) => Ok(json!({
            "status":"recorded",
            "event_id":result.event().event_id(),
            "overall":result.coaching().overall,
            "reason_ids":result.coaching().reason_ids,
            "recommendation_template_ids":result.coaching().recommendation_template_ids,
        })),
        EvaluationResponse::DuplicateAccepted(result) => Ok(json!({
            "status":"duplicate_accepted",
            "event_id":result.event().event_id(),
            "overall":result.coaching().overall,
            "reason_ids":result.coaching().reason_ids,
            "recommendation_template_ids":result.coaching().recommendation_template_ids,
        })),
    }
}

#[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux", test))]
fn read_required_response(
    stream: &mut (impl Read + Write),
) -> Result<ServerMessageV2, CliErrorCode> {
    read_server_message_v2(stream)
        .map_err(map_ipc_error)?
        .ok_or(CliErrorCode::AgentUnavailable)
}

#[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux", test))]
fn map_ipc_error(error: IpcError) -> CliErrorCode {
    match error {
        IpcError::PayloadTooLarge => CliErrorCode::PayloadTooLarge,
        IpcError::InvalidAdapterIdentity | IpcError::InvalidFrame => CliErrorCode::InvalidInput,
        IpcError::InvalidAuthentication
        | IpcError::ServerAuthenticationFailed
        | IpcError::ServerRejectedV2(
            ErrorCodeV2::UnauthenticatedAdapter
            | ErrorCodeV2::HandshakeFailed
            | ErrorCodeV2::ChallengeExpired,
        ) => CliErrorCode::AuthenticationFailed,
        IpcError::ServerRejectedV2(ErrorCodeV2::CoreUnavailable) => CliErrorCode::AgentUnavailable,
        IpcError::ServerRejectedV2(ErrorCodeV2::PayloadTooLarge) => CliErrorCode::PayloadTooLarge,
        IpcError::ServerRejectedV2(ErrorCodeV2::IdempotencyConflict) => {
            CliErrorCode::IdempotencyConflict
        }
        IpcError::RandomnessUnavailable => CliErrorCode::InternalError,
        _ => CliErrorCode::ProtocolError,
    }
}

#[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux", test))]
fn read_bounded_prompt(reader: &mut impl Read) -> Result<String, CliErrorCode> {
    let mut bytes = Vec::new();
    if reader
        .take((MAX_PROMPT_BYTES + 1) as u64)
        .read_to_end(&mut bytes)
        .is_err()
    {
        bytes.fill(0);
        return Err(CliErrorCode::InvalidInput);
    }
    if bytes.len() > MAX_PROMPT_BYTES {
        bytes.fill(0);
        return Err(CliErrorCode::PayloadTooLarge);
    }
    String::from_utf8(bytes).map_err(|error| {
        let mut bytes = error.into_bytes();
        bytes.fill(0);
        CliErrorCode::InvalidInput
    })
}

fn run_dev_ingest() -> Result<Value, CliErrorCode> {
    let mut body = Zeroizing::new(String::new());
    io::stdin()
        .take(DEV_MAX_STDIN_BYTES + 1)
        .read_to_string(&mut body)
        .map_err(|_| CliErrorCode::InvalidInput)?;
    if body.len() as u64 > DEV_MAX_STDIN_BYTES {
        return Err(CliErrorCode::PayloadTooLarge);
    }
    let input = serde_json::from_str(&body).map_err(|_| CliErrorCode::InvalidInput)?;
    let secret = ephemeral_install_secret().map_err(|_| CliErrorCode::InternalError)?;
    let result = PromptProcessor::new(PrototypeRulesScorer, secret)
        .and_then(|mut processor| processor.process(input))
        .map_err(|_| CliErrorCode::InvalidInput)?;
    match result {
        ProcessOutcome::Accepted(event) => serde_json::to_value(event)
            .map(|event| json!({"status":"dev_phase0", "event":event}))
            .map_err(|_| CliErrorCode::InternalError),
        ProcessOutcome::Duplicate => Ok(json!({"status":"dev_phase0_duplicate"})),
    }
}

#[cfg(test)]
mod tests {
    use std::{collections::VecDeque, io::Cursor};

    use measurably_contracts::{CoachingResultV1, CoreRecordedAt, UnrecordedPromptEvaluatedV1};
    use measurably_ipc::{
        AdapterRole, AuthenticationBinding, CHALLENGE_TTL_MS, ClientMessageV2, EvaluationResult,
        MAX_FRAME_BYTES, MAX_HISTORY_ITEMS, MAX_REQUESTS_PER_CONNECTION, SessionKeysV2,
        create_server_authentication_proof_v2, create_server_finished_v2,
        derive_session_encryption_key_v2, open_sealed_prompt_input_v2, random_authentication_value,
        read_client_message_v2, verify_client_request_authentication_v2, write_server_message_v2,
    };

    use super::*;

    const SECRET: [u8; 32] = [7; 32];

    fn evaluation_result(event_id: &str) -> EvaluationResult {
        let event = UnrecordedPromptEvaluatedV1::parse_json(
            serde_json::json!({
                "schema_version":"1.0",
                "event_id":event_id,
                "event_type":"prompt_evaluated",
                "occurred_at":"2023-11-14T22:13:20.000Z",
                "session_ref":null,
                "source":{
                    "family":"measurably","surface":"cli",
                    "adapter_id":CLI_ADAPTER_ID,"adapter_version":CLI_ADAPTER_VERSION,
                    "capture_method":"cli_explicit","source_version_bucket":"0.1"
                },
                "context":{
                    "task_profile":"build","task_class":"implementation",
                    "session_context":"current_prompt_only","os_family":"macos",
                    "architecture":"arm64"
                },
                "payload":{
                    "length_bucket":"9_32","token_bucket":"9_32",
                    "readiness":{
                        "overall":70,"objective_clarity":70,"context_sufficiency":70,
                        "constraints_authority":70,"acceptance_verification":70,
                        "output_expectation":70,"iteration_leverage":70,"confidence":70
                    },
                    "engine_version":"2.0.0-alpha.1","rubric_version":"build-1.0.0",
                    "policy_version":"observe-1.0.0",
                    "fired_rule_ids":["readiness.context.missing"],"model":null
                }
            })
            .to_string()
            .as_bytes(),
        )
        .unwrap()
        .record(CoreRecordedAt::from_utc_millis("2023-11-14T22:13:20.001Z").unwrap())
        .unwrap();
        let coaching = CoachingResultV1::new(
            70,
            vec!["readiness.context.missing".to_owned()],
            vec!["improve.context_engineering".to_owned()],
        )
        .unwrap();
        EvaluationResult::new(event, coaching).unwrap()
    }

    struct MockAgentStream {
        incoming: VecDeque<u8>,
        outgoing: Vec<u8>,
        stage: u8,
        session_keys: Option<SessionKeysV2>,
    }

    impl MockAgentStream {
        fn new() -> Self {
            Self {
                incoming: VecDeque::new(),
                outgoing: Vec::new(),
                stage: 0,
                session_keys: None,
            }
        }

        fn queue(&mut self, response: ServerMessageV2) {
            let mut frame = Vec::new();
            write_server_message_v2(&mut frame, &response).unwrap();
            self.incoming.extend(frame);
        }

        fn handle_frame(&mut self) {
            let message = read_client_message_v2(&mut Cursor::new(&self.outgoing))
                .unwrap()
                .unwrap();
            self.outgoing.fill(0);
            self.outgoing.clear();
            match (self.stage, message) {
                (
                    0,
                    ClientMessageV2::Hello {
                        client_nonce,
                        adapter_id,
                        adapter_version,
                        ..
                    },
                ) => {
                    assert_eq!(adapter_id, CLI_ADAPTER_ID);
                    assert_eq!(adapter_version, CLI_ADAPTER_VERSION);
                    let challenge_id = random_authentication_value().unwrap();
                    let challenge = random_authentication_value().unwrap();
                    let binding = AuthenticationBinding {
                        challenge_id: &challenge_id,
                        challenge: &challenge,
                        client_nonce: &client_nonce,
                        adapter_id: CLI_ADAPTER_ID,
                        adapter_version: CLI_ADAPTER_VERSION,
                    };
                    let proof = create_server_authentication_proof_v2(&SECRET, &binding).unwrap();
                    self.session_keys =
                        Some(derive_session_encryption_key_v2(&SECRET, &binding).unwrap());
                    self.queue(ServerMessageV2::Challenge {
                        protocol_version: AGENT_IPC_PROTOCOL_VERSION_V2.to_owned(),
                        challenge_id,
                        challenge,
                        server_proof: proof,
                        expires_in_ms: CHALLENGE_TTL_MS,
                    });
                }
                (1, ClientMessageV2::Authenticate { .. }) => {
                    let connection_id = random_authentication_value().unwrap();
                    let server_finished = create_server_finished_v2(
                        self.session_keys.as_ref().unwrap(),
                        &connection_id,
                        AdapterRole::Cli,
                    )
                    .unwrap();
                    self.queue(ServerMessageV2::Authenticated {
                        protocol_version: AGENT_IPC_PROTOCOL_VERSION_V2.to_owned(),
                        connection_id,
                        role: AdapterRole::Cli,
                        capabilities: AdapterRole::Cli.capabilities().to_vec(),
                        max_frame_bytes: MAX_FRAME_BYTES,
                        max_requests_per_connection: MAX_REQUESTS_PER_CONNECTION,
                        max_history_items: MAX_HISTORY_ITEMS,
                        next_sequence: 1,
                        server_finished,
                    });
                }
                (
                    2,
                    ref message @ ClientMessageV2::Health {
                        ref connection_id,
                        sequence,
                        ..
                    },
                ) => {
                    verify_client_request_authentication_v2(
                        message,
                        self.session_keys.as_ref().unwrap(),
                    )
                    .unwrap();
                    let response = ServerMessageV2::authenticated_health(
                        self.session_keys.as_ref().unwrap(),
                        connection_id,
                        sequence + 1,
                    )
                    .unwrap();
                    self.queue(response);
                }
                (
                    2,
                    ClientMessageV2::Evaluate {
                        connection_id,
                        sequence,
                        sealed,
                        ..
                    },
                ) => {
                    let input = open_sealed_prompt_input_v2(
                        sealed,
                        self.session_keys.as_ref().unwrap(),
                        &connection_id,
                        sequence,
                        AdapterRole::Cli,
                        CLI_ADAPTER_ID,
                        CLI_ADAPTER_VERSION,
                    )
                    .unwrap();
                    let event_id = input.with_contract(|contract| {
                        assert_eq!(contract.source.adapter_id, CLI_ADAPTER_ID);
                        assert_eq!(contract.source.family, SourceFamily::Measurably);
                        assert_eq!(contract.source.surface, SourceSurface::Cli);
                        assert_eq!(contract.source.capture_method, CaptureMethod::CliExplicit);
                        assert_eq!(contract.prompt, "private prompt canary");
                        contract.event_id.clone()
                    });
                    let response = ServerMessageV2::authenticated_duplicate(
                        self.session_keys.as_ref().unwrap(),
                        &connection_id,
                        sequence + 1,
                        evaluation_result(&event_id),
                    )
                    .unwrap();
                    self.queue(response);
                }
                _ => panic!("unexpected protocol stage"),
            }
            self.stage += 1;
        }
    }

    impl Read for MockAgentStream {
        fn read(&mut self, buffer: &mut [u8]) -> io::Result<usize> {
            let count = buffer.len().min(self.incoming.len());
            for slot in &mut buffer[..count] {
                *slot = self.incoming.pop_front().unwrap();
            }
            Ok(count)
        }
    }

    impl Write for MockAgentStream {
        fn write(&mut self, buffer: &[u8]) -> io::Result<usize> {
            self.outgoing.extend_from_slice(buffer);
            Ok(buffer.len())
        }

        fn flush(&mut self) -> io::Result<()> {
            self.handle_frame();
            Ok(())
        }
    }

    #[test]
    fn command_parser_accepts_only_explicit_content_free_arguments() {
        assert_eq!(
            parse_command(&[
                "coach".to_owned(),
                "--event-id".to_owned(),
                "11111111-1111-4111-8111-111111111111".to_owned(),
                "--occurred-at-ms".to_owned(),
                "1700000000000".to_owned(),
            ]),
            Ok(Command::Coach {
                event_id: "11111111-1111-4111-8111-111111111111".to_owned(),
                occurred_at_ms: 1_700_000_000_000,
            })
        );
        assert_eq!(
            parse_command(&["coach".to_owned(), "private prompt in argv".to_owned()]),
            Err(CliErrorCode::InvalidArguments)
        );
        assert_eq!(
            parse_command(&["ingest".to_owned()]),
            Err(CliErrorCode::InvalidArguments)
        );
    }

    #[test]
    fn bounded_stdin_rejects_oversize_and_invalid_utf8() {
        assert_eq!(
            read_bounded_prompt(&mut Cursor::new(vec![b'x'; MAX_PROMPT_BYTES + 1])),
            Err(CliErrorCode::PayloadTooLarge)
        );
        assert_eq!(
            read_bounded_prompt(&mut Cursor::new(vec![0xff])),
            Err(CliErrorCode::InvalidInput)
        );
    }

    #[test]
    fn authenticated_health_and_coach_emit_only_content_free_json() {
        let mut health_stream = MockAgentStream::new();
        let mut health_client = authenticate_over_stream(&mut health_stream, SECRET).unwrap();
        let health = run_agent_health_over_stream(&mut health_stream, &mut health_client).unwrap();
        assert_eq!(health["status"], "ready");
        assert!(!health.to_string().contains("private"));

        let mut coach_stream = MockAgentStream::new();
        let mut coach_client = authenticate_over_stream(&mut coach_stream, SECRET).unwrap();
        let output = run_coach_over_stream(
            &mut coach_stream,
            &mut coach_client,
            "11111111-1111-4111-8111-111111111111".to_owned(),
            1_700_000_000_000,
            "private prompt canary".to_owned(),
        )
        .unwrap();
        assert_eq!(output["status"], "duplicate_accepted");
        assert!(!output.to_string().contains("private prompt canary"));
        assert!(coach_stream.outgoing.is_empty());
    }

    #[test]
    fn errors_are_stable_and_body_free() {
        assert_eq!(
            error_output(CliErrorCode::AuthenticationFailed),
            json!({"status":"error","code":"authentication_failed"})
        );
        let rendered = error_output(map_ipc_error(IpcError::ServerRejectedV2(
            ErrorCodeV2::InvalidRequest,
        )))
        .to_string();
        assert_eq!(rendered, r#"{"code":"protocol_error","status":"error"}"#);
        assert!(!rendered.contains("message"));
        assert_eq!(
            error_output(map_ipc_error(IpcError::ServerRejectedV2(
                ErrorCodeV2::IdempotencyConflict,
            ))),
            json!({"status":"error","code":"idempotency_conflict"})
        );
    }
}
