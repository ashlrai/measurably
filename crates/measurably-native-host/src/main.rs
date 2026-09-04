#![cfg_attr(
    not(any(target_os = "macos", target_os = "windows", target_os = "linux")),
    allow(dead_code, unused_imports)
)]

use std::{
    io::{self, Read, Write},
    time::{Duration, Instant},
};

#[cfg(feature = "insecure-dev-bootstrap")]
use std::env;

use measurably_contracts::{
    CaptureMethod, CoachingResultV1, NATIVE_AUTH_PROTOCOL_VERSION, NativeClientMessage,
    NativeHostErrorCode, NativeHostMessage, PromptInput, SourceSurface, validate_adapter_identity,
    validate_chromium_extension_origin,
};
use measurably_core::{
    InstallSecret, NativeAuthBinding, create_native_server_proof, random_native_auth_value,
    validate_native_auth_nonce, verify_native_client_proof,
};
use measurably_ipc::{
    AgentIpcV2Client, ErrorCodeV2, EvaluationResponse, IpcError, read_server_message_v2,
    write_encoded_client_request_v2,
};
#[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux"))]
use measurably_keystore::{AdapterIdentity, KeyStore, OsKeyStore, SecretPurpose};
use zeroize::Zeroizing;

const MAX_NATIVE_MESSAGE_BYTES: usize = 64 * 1024;
const CHALLENGE_TTL: Duration = Duration::from_secs(30);
const BROWSER_HOST_ADAPTER_ID: &str = "dev.measurably.browser-host";
const BROWSER_HOST_ADAPTER_VERSION: &str = env!("CARGO_PKG_VERSION");
#[cfg(feature = "insecure-dev-bootstrap")]
const ALLOWED_ORIGIN_ENV: &str = "MEASURABLY_NATIVE_ALLOWED_ORIGIN";
#[cfg(feature = "insecure-dev-bootstrap")]
const INSTALL_SECRET_ENV: &str = "MEASURABLY_NATIVE_INSTALL_SECRET_B64";

fn main() {
    let result = load_runtime_configuration().and_then(run_configured);
    if let Err(code) = result {
        // Body-free by design: neither input, configuration, secret, nor parser
        // details are ever copied to stderr.
        eprintln!("{}", startup_error(code));
        std::process::exit(1);
    }
}

fn startup_error(code: NativeHostErrorCode) -> serde_json::Value {
    serde_json::json!({"status":"error", "code":code})
}

#[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux"))]
fn run_configured(configuration: HostConfiguration) -> Result<(), NativeHostErrorCode> {
    let forwarder = AgentCoreForwarder::connect()?;
    run(io::stdin(), io::stdout(), configuration, forwarder)
}

#[cfg(not(any(target_os = "macos", target_os = "windows", target_os = "linux")))]
fn run_configured(_configuration: HostConfiguration) -> Result<(), NativeHostErrorCode> {
    Err(NativeHostErrorCode::UnsupportedPlatform)
}

/// Production builds fail closed until the OS credential provider supplies the
/// install secret. Environment snapshots are not an acceptable production
/// secret boundary.
#[cfg(all(
    not(feature = "insecure-dev-bootstrap"),
    any(target_os = "macos", target_os = "windows", target_os = "linux")
))]
fn load_runtime_configuration() -> Result<HostConfiguration, NativeHostErrorCode> {
    Err(NativeHostErrorCode::UnauthenticatedAdapter)
}

#[cfg(all(
    not(feature = "insecure-dev-bootstrap"),
    not(any(target_os = "macos", target_os = "windows", target_os = "linux"))
))]
fn load_runtime_configuration() -> Result<HostConfiguration, NativeHostErrorCode> {
    Err(NativeHostErrorCode::UnsupportedPlatform)
}

/// Explicitly opt-in development harness. This feature must never be enabled in
/// a distributed package because process environments may be inspectable.
#[cfg(feature = "insecure-dev-bootstrap")]
fn load_runtime_configuration() -> Result<HostConfiguration, NativeHostErrorCode> {
    let browser_origin = env::args()
        .nth(1)
        .ok_or(NativeHostErrorCode::UnauthenticatedAdapter)?;
    let allowed_origin =
        env::var(ALLOWED_ORIGIN_ENV).map_err(|_| NativeHostErrorCode::UnauthenticatedAdapter)?;
    let encoded_secret =
        env::var(INSTALL_SECRET_ENV).map_err(|_| NativeHostErrorCode::UnauthenticatedAdapter)?;
    let secret = InstallSecret::from_base64url(&encoded_secret)
        .map_err(|_| NativeHostErrorCode::UnauthenticatedAdapter)?;
    HostConfiguration::new(allowed_origin, browser_origin, secret)
}

struct HostConfiguration {
    extension_origin: String,
    install_secret: InstallSecret,
}

impl HostConfiguration {
    #[cfg(any(test, feature = "insecure-dev-bootstrap"))]
    fn new(
        allowed_origin: String,
        browser_origin: String,
        install_secret: InstallSecret,
    ) -> Result<Self, NativeHostErrorCode> {
        validate_chromium_extension_origin(&allowed_origin)
            .map_err(|_| NativeHostErrorCode::UnauthenticatedAdapter)?;
        if allowed_origin != browser_origin {
            return Err(NativeHostErrorCode::UnauthenticatedAdapter);
        }
        Ok(Self {
            extension_origin: allowed_origin,
            install_secret,
        })
    }
}

enum CoreForwardOutcome {
    Recorded {
        event_id: String,
        coaching: CoachingResultV1,
    },
    DuplicateAccepted {
        event_id: String,
        coaching: CoachingResultV1,
    },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum CoreForwardError {
    Unavailable,
    Rejected,
    IdempotencyConflict,
}

trait NativeCoreForwarder {
    fn forward(&mut self, input: &PromptInput) -> Result<CoreForwardOutcome, CoreForwardError>;
}

/// Persistent inner connection from the browser native host to the sole local
/// agent writer. Construction authenticates the dedicated BrowserHost role
/// before any browser prompt is accepted.
struct AgentCoreForwarder<S> {
    stream: S,
    client: AgentIpcV2Client,
}

#[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux"))]
impl AgentCoreForwarder<measurably_platform::local_ipc::VerifiedLocalStream> {
    fn connect() -> Result<Self, NativeHostErrorCode> {
        let key_store = OsKeyStore::new();
        let mut stream = connect_live_agent(&key_store)?;
        let key = key_store
            .load(SecretPurpose::AdapterAuthentication(
                AdapterIdentity::BrowserHost,
            ))
            .map_err(|_| NativeHostErrorCode::CoreUnavailable)?
            .ok_or(NativeHostErrorCode::CoreUnavailable)?;
        let client = key.expose(|secret| authenticate_agent(&mut stream, *secret))?;
        Ok(Self { stream, client })
    }
}

#[cfg(any(target_os = "macos", target_os = "linux"))]
fn connect_live_agent(
    _key_store: &OsKeyStore,
) -> Result<measurably_platform::local_ipc::VerifiedLocalStream, NativeHostErrorCode> {
    measurably_platform::local_ipc::connect_default()
        .map_err(|_| NativeHostErrorCode::CoreUnavailable)
}

#[cfg(target_os = "windows")]
fn connect_live_agent(
    key_store: &OsKeyStore,
) -> Result<measurably_platform::local_ipc::VerifiedLocalStream, NativeHostErrorCode> {
    let endpoint = key_store
        .load(SecretPurpose::IpcEndpointCapability)
        .map_err(|_| NativeHostErrorCode::CoreUnavailable)?
        .ok_or(NativeHostErrorCode::CoreUnavailable)?;
    endpoint
        .expose(measurably_platform::local_ipc::connect_default)
        .map_err(|_| NativeHostErrorCode::CoreUnavailable)
}

impl<S: Read + Write> NativeCoreForwarder for AgentCoreForwarder<S> {
    fn forward(&mut self, input: &PromptInput) -> Result<CoreForwardOutcome, CoreForwardError> {
        let request = self
            .client
            .evaluate_contract_request(input)
            .map_err(map_ipc_forward_error)?;
        write_encoded_client_request_v2(&mut self.stream, request)
            .map_err(map_ipc_forward_error)?;
        let response = read_server_message_v2(&mut self.stream)
            .map_err(map_ipc_forward_error)?
            .ok_or(CoreForwardError::Unavailable)?;
        match self
            .client
            .accept_evaluation(response)
            .map_err(map_ipc_forward_error)?
        {
            EvaluationResponse::Recorded(result) => Ok(CoreForwardOutcome::Recorded {
                event_id: result.event().event_id().to_owned(),
                coaching: result.coaching().clone(),
            }),
            EvaluationResponse::DuplicateAccepted(result) => {
                Ok(CoreForwardOutcome::DuplicateAccepted {
                    event_id: result.event().event_id().to_owned(),
                    coaching: result.coaching().clone(),
                })
            }
        }
    }
}

fn authenticate_agent(
    stream: &mut (impl Read + Write),
    secret: [u8; 32],
) -> Result<AgentIpcV2Client, NativeHostErrorCode> {
    let mut client = AgentIpcV2Client::new(
        BROWSER_HOST_ADAPTER_ID,
        BROWSER_HOST_ADAPTER_VERSION,
        secret,
    )
    .map_err(|_| NativeHostErrorCode::CoreUnavailable)?;
    let hello = client
        .begin_handshake()
        .map_err(|_| NativeHostErrorCode::CoreUnavailable)?;
    write_encoded_client_request_v2(stream, hello)
        .map_err(|_| NativeHostErrorCode::CoreUnavailable)?;
    let challenge = read_server_message_v2(stream)
        .map_err(|_| NativeHostErrorCode::CoreUnavailable)?
        .ok_or(NativeHostErrorCode::CoreUnavailable)?;
    let authentication = client
        .accept_challenge(challenge)
        .map_err(|_| NativeHostErrorCode::CoreUnavailable)?;
    write_encoded_client_request_v2(stream, authentication)
        .map_err(|_| NativeHostErrorCode::CoreUnavailable)?;
    let authenticated = read_server_message_v2(stream)
        .map_err(|_| NativeHostErrorCode::CoreUnavailable)?
        .ok_or(NativeHostErrorCode::CoreUnavailable)?;
    client
        .accept_authenticated(authenticated)
        .map_err(|_| NativeHostErrorCode::CoreUnavailable)?;
    Ok(client)
}

fn map_ipc_forward_error(error: IpcError) -> CoreForwardError {
    match error {
        IpcError::InvalidFrame
        | IpcError::PayloadTooLarge
        | IpcError::InvalidAdapterIdentity
        | IpcError::ServerRejectedV2(ErrorCodeV2::InvalidRequest) => CoreForwardError::Rejected,
        IpcError::ServerRejectedV2(ErrorCodeV2::IdempotencyConflict) => {
            CoreForwardError::IdempotencyConflict
        }
        _ => CoreForwardError::Unavailable,
    }
}

enum ConnectionState {
    AwaitingHello,
    Challenge {
        challenge_id: String,
        challenge: String,
        client_nonce: String,
        adapter_id: String,
        adapter_version: String,
        issued_at: Instant,
    },
    Authenticated {
        connection_id: String,
        next_sequence: u64,
        adapter_id: String,
        adapter_version: String,
    },
    Closed,
}

struct NativeHostSession<F> {
    configuration: HostConfiguration,
    forwarder: F,
    state: ConnectionState,
    challenge_ttl: Duration,
}

impl<F: NativeCoreForwarder> NativeHostSession<F> {
    fn new(configuration: HostConfiguration, forwarder: F) -> Self {
        Self {
            configuration,
            forwarder,
            state: ConnectionState::AwaitingHello,
            challenge_ttl: CHALLENGE_TTL,
        }
    }

    #[cfg(test)]
    fn with_challenge_ttl(mut self, challenge_ttl: Duration) -> Self {
        self.challenge_ttl = challenge_ttl;
        self
    }

    fn handle(
        &mut self,
        message: NativeClientMessage,
    ) -> Result<NativeHostMessage, NativeHostErrorCode> {
        match message {
            NativeClientMessage::Hello {
                protocol_version,
                extension_origin,
                adapter_id,
                adapter_version,
                client_nonce,
            } => self.handle_hello(
                protocol_version,
                extension_origin,
                adapter_id,
                adapter_version,
                client_nonce,
            ),
            NativeClientMessage::Authenticate {
                protocol_version,
                challenge_id,
                proof,
            } => self.handle_authenticate(protocol_version, challenge_id, proof),
            NativeClientMessage::Submit {
                protocol_version,
                connection_id,
                sequence,
                input,
            } => self.handle_submit(protocol_version, connection_id, sequence, input),
        }
    }

    fn handle_hello(
        &mut self,
        protocol_version: String,
        extension_origin: String,
        adapter_id: String,
        adapter_version: String,
        client_nonce: String,
    ) -> Result<NativeHostMessage, NativeHostErrorCode> {
        if !matches!(self.state, ConnectionState::AwaitingHello) {
            self.state = ConnectionState::Closed;
            return Err(NativeHostErrorCode::ReplayDetected);
        }
        if protocol_version != NATIVE_AUTH_PROTOCOL_VERSION {
            self.state = ConnectionState::Closed;
            return Err(NativeHostErrorCode::UnsupportedContract);
        }
        if extension_origin != self.configuration.extension_origin
            || validate_chromium_extension_origin(&extension_origin).is_err()
        {
            self.state = ConnectionState::Closed;
            return Err(NativeHostErrorCode::UnauthenticatedAdapter);
        }
        if validate_adapter_identity(&adapter_id, &adapter_version).is_err()
            || adapter_id != BROWSER_HOST_ADAPTER_ID
            || adapter_version != BROWSER_HOST_ADAPTER_VERSION
            || validate_native_auth_nonce(&client_nonce).is_err()
        {
            self.state = ConnectionState::Closed;
            return Err(NativeHostErrorCode::HandshakeFailed);
        }

        let challenge_id = random_native_auth_value().map_err(|_| {
            self.state = ConnectionState::Closed;
            NativeHostErrorCode::HandshakeFailed
        })?;
        let challenge = random_native_auth_value().map_err(|_| {
            self.state = ConnectionState::Closed;
            NativeHostErrorCode::HandshakeFailed
        })?;
        let server_proof = create_native_server_proof(
            &self.configuration.install_secret,
            &NativeAuthBinding {
                challenge_id: &challenge_id,
                challenge: &challenge,
                client_nonce: &client_nonce,
                extension_origin: &extension_origin,
                adapter_id: &adapter_id,
                adapter_version: &adapter_version,
            },
        )
        .map_err(|_| {
            self.state = ConnectionState::Closed;
            NativeHostErrorCode::HandshakeFailed
        })?;
        self.state = ConnectionState::Challenge {
            challenge_id: challenge_id.clone(),
            challenge: challenge.clone(),
            client_nonce,
            adapter_id,
            adapter_version,
            issued_at: Instant::now(),
        };
        Ok(NativeHostMessage::Challenge {
            protocol_version: NATIVE_AUTH_PROTOCOL_VERSION.to_owned(),
            challenge_id,
            challenge,
            server_proof,
            expires_in_ms: self.challenge_ttl.as_millis() as u64,
        })
    }

    fn handle_authenticate(
        &mut self,
        protocol_version: String,
        supplied_challenge_id: String,
        proof: String,
    ) -> Result<NativeHostMessage, NativeHostErrorCode> {
        if protocol_version != NATIVE_AUTH_PROTOCOL_VERSION {
            self.state = ConnectionState::Closed;
            return Err(NativeHostErrorCode::UnsupportedContract);
        }

        // Taking the challenge before verification makes every challenge
        // single-use, including failed and expired attempts.
        let previous = std::mem::replace(&mut self.state, ConnectionState::Closed);
        let ConnectionState::Challenge {
            challenge_id,
            challenge,
            client_nonce,
            adapter_id,
            adapter_version,
            issued_at,
        } = previous
        else {
            return Err(NativeHostErrorCode::ReplayDetected);
        };
        if issued_at.elapsed() >= self.challenge_ttl {
            return Err(NativeHostErrorCode::ChallengeExpired);
        }
        if supplied_challenge_id != challenge_id {
            return Err(NativeHostErrorCode::HandshakeFailed);
        }

        let binding = NativeAuthBinding {
            challenge_id: &challenge_id,
            challenge: &challenge,
            client_nonce: &client_nonce,
            extension_origin: &self.configuration.extension_origin,
            adapter_id: &adapter_id,
            adapter_version: &adapter_version,
        };
        verify_native_client_proof(&self.configuration.install_secret, &binding, &proof)
            .map_err(|_| NativeHostErrorCode::HandshakeFailed)?;

        let connection_id =
            random_native_auth_value().map_err(|_| NativeHostErrorCode::HandshakeFailed)?;
        self.state = ConnectionState::Authenticated {
            connection_id: connection_id.clone(),
            next_sequence: 1,
            adapter_id,
            adapter_version,
        };
        Ok(NativeHostMessage::Authenticated {
            protocol_version: NATIVE_AUTH_PROTOCOL_VERSION.to_owned(),
            connection_id,
            max_message_bytes: MAX_NATIVE_MESSAGE_BYTES,
            next_sequence: 1,
        })
    }

    fn handle_submit(
        &mut self,
        protocol_version: String,
        supplied_connection_id: String,
        sequence: u64,
        input: PromptInput,
    ) -> Result<NativeHostMessage, NativeHostErrorCode> {
        if protocol_version != NATIVE_AUTH_PROTOCOL_VERSION {
            self.state = ConnectionState::Closed;
            return Err(NativeHostErrorCode::UnsupportedContract);
        }
        let ConnectionState::Authenticated {
            connection_id,
            next_sequence,
            adapter_id,
            adapter_version,
        } = &mut self.state
        else {
            self.state = ConnectionState::Closed;
            return Err(NativeHostErrorCode::UnauthenticatedAdapter);
        };
        if supplied_connection_id != *connection_id || sequence != *next_sequence {
            self.state = ConnectionState::Closed;
            return Err(NativeHostErrorCode::ReplayDetected);
        }
        if input.validate().is_err()
            || input.source.adapter_id != *adapter_id
            || input.source.adapter_version != *adapter_version
            || input.source.surface != SourceSurface::Browser
            || input.source.capture_method != CaptureMethod::BrowserExtension
        {
            self.state = ConnectionState::Closed;
            return Err(NativeHostErrorCode::InvalidEvent);
        }

        let result = self
            .forwarder
            .forward(&input)
            .map_err(|error| match error {
                CoreForwardError::Unavailable => NativeHostErrorCode::CoreUnavailable,
                CoreForwardError::Rejected => NativeHostErrorCode::InvalidEvent,
                CoreForwardError::IdempotencyConflict => NativeHostErrorCode::IdempotencyConflict,
            })?;
        *next_sequence = next_sequence
            .checked_add(1)
            .ok_or(NativeHostErrorCode::ReplayDetected)?;
        match result {
            CoreForwardOutcome::Recorded { event_id, coaching } => {
                Ok(NativeHostMessage::Recorded { event_id, coaching })
            }
            CoreForwardOutcome::DuplicateAccepted { event_id, coaching } => {
                Ok(NativeHostMessage::DuplicateAccepted { event_id, coaching })
            }
        }
    }
}

fn run(
    mut reader: impl Read,
    mut writer: impl Write,
    configuration: HostConfiguration,
    forwarder: impl NativeCoreForwarder,
) -> Result<(), NativeHostErrorCode> {
    let mut session = NativeHostSession::new(configuration, forwarder);
    loop {
        let Some(body) = read_frame(&mut reader)? else {
            return Ok(());
        };
        let body = Zeroizing::new(body);
        let message: NativeClientMessage = match serde_json::from_slice(&body) {
            Ok(message) => message,
            Err(_) => {
                write_message(
                    &mut writer,
                    &NativeHostMessage::Error {
                        code: NativeHostErrorCode::InvalidFrame,
                    },
                )?;
                return Err(NativeHostErrorCode::InvalidFrame);
            }
        };
        match session.handle(message) {
            Ok(response) => write_message(&mut writer, &response)?,
            Err(code) => {
                write_message(&mut writer, &NativeHostMessage::Error { code })?;
                return Err(code);
            }
        }
    }
}

fn read_frame(reader: &mut impl Read) -> Result<Option<Vec<u8>>, NativeHostErrorCode> {
    let mut length_bytes = [0_u8; 4];
    let first = reader
        .read(&mut length_bytes[..1])
        .map_err(|_| NativeHostErrorCode::InvalidFrame)?;
    if first == 0 {
        return Ok(None);
    }
    reader
        .read_exact(&mut length_bytes[1..])
        .map_err(|_| NativeHostErrorCode::InvalidFrame)?;
    let length = u32::from_ne_bytes(length_bytes) as usize;
    if length == 0 {
        return Err(NativeHostErrorCode::InvalidFrame);
    }
    if length > MAX_NATIVE_MESSAGE_BYTES {
        return Err(NativeHostErrorCode::PayloadTooLarge);
    }
    let mut body = vec![0_u8; length];
    reader
        .read_exact(&mut body)
        .map_err(|_| NativeHostErrorCode::InvalidFrame)?;
    Ok(Some(body))
}

fn write_message(
    writer: &mut impl Write,
    response: &NativeHostMessage,
) -> Result<(), NativeHostErrorCode> {
    let response = serde_json::to_vec(response).map_err(|_| NativeHostErrorCode::InvalidFrame)?;
    if response.len() > MAX_NATIVE_MESSAGE_BYTES {
        return Err(NativeHostErrorCode::PayloadTooLarge);
    }
    writer
        .write_all(&(response.len() as u32).to_ne_bytes())
        .and_then(|_| writer.write_all(&response))
        .and_then(|_| writer.flush())
        .map_err(|_| NativeHostErrorCode::InvalidFrame)
}

#[cfg(test)]
mod tests {
    use std::{
        collections::{HashSet, VecDeque},
        io::Cursor,
    };

    use super::*;
    use measurably_core::{
        CorePromptEvaluatorV1, CurrentPlatform, OfflineRulesScorerV1, SystemCoreClock,
        create_native_client_proof, create_native_server_proof, verify_native_server_proof,
    };
    use measurably_ipc::{
        AGENT_IPC_PROTOCOL_VERSION_V2, AdapterRole, AuthenticationBinding,
        CHALLENGE_TTL_MS as AGENT_CHALLENGE_TTL_MS, ClientMessageV2, EvaluationResult,
        MAX_FRAME_BYTES, MAX_HISTORY_ITEMS, MAX_REQUESTS_PER_CONNECTION, ServerMessageV2,
        SessionKeysV2, create_server_authentication_proof_v2, create_server_finished_v2,
        derive_session_encryption_key_v2, open_sealed_prompt_input_v2, random_authentication_value,
        read_client_message_v2, write_server_message_v2,
    };

    const ORIGIN: &str = "chrome-extension://abcdefghijklmnopabcdefghijklmnop/";
    const ADAPTER_ID: &str = BROWSER_HOST_ADAPTER_ID;
    const ADAPTER_VERSION: &str = BROWSER_HOST_ADAPTER_VERSION;
    const SECRET_BYTES: [u8; 32] = [77_u8; 32];

    struct TestForwarder(HashSet<String>);

    impl TestForwarder {
        fn new() -> Self {
            Self(HashSet::new())
        }
    }

    impl NativeCoreForwarder for TestForwarder {
        fn forward(&mut self, input: &PromptInput) -> Result<CoreForwardOutcome, CoreForwardError> {
            if !self.0.insert(input.event_id.clone()) {
                return Ok(CoreForwardOutcome::DuplicateAccepted {
                    event_id: input.event_id.clone(),
                    coaching: CoachingResultV1::new(
                        55,
                        vec!["readiness.context.missing".to_owned()],
                        vec!["improve.context_engineering".to_owned()],
                    )
                    .unwrap(),
                });
            }
            Ok(CoreForwardOutcome::Recorded {
                event_id: input.event_id.clone(),
                coaching: CoachingResultV1::new(
                    55,
                    vec!["readiness.context.missing".to_owned()],
                    vec!["improve.context_engineering".to_owned()],
                )
                .unwrap(),
            })
        }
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
                    assert_eq!(adapter_id, BROWSER_HOST_ADAPTER_ID);
                    assert_eq!(adapter_version, BROWSER_HOST_ADAPTER_VERSION);
                    let challenge_id = random_authentication_value().unwrap();
                    let challenge = random_authentication_value().unwrap();
                    let binding = AuthenticationBinding {
                        challenge_id: &challenge_id,
                        challenge: &challenge,
                        client_nonce: &client_nonce,
                        adapter_id: BROWSER_HOST_ADAPTER_ID,
                        adapter_version: BROWSER_HOST_ADAPTER_VERSION,
                    };
                    let proof =
                        create_server_authentication_proof_v2(&SECRET_BYTES, &binding).unwrap();
                    self.session_keys =
                        Some(derive_session_encryption_key_v2(&SECRET_BYTES, &binding).unwrap());
                    self.queue(ServerMessageV2::Challenge {
                        protocol_version: AGENT_IPC_PROTOCOL_VERSION_V2.to_owned(),
                        challenge_id,
                        challenge,
                        server_proof: proof,
                        expires_in_ms: AGENT_CHALLENGE_TTL_MS,
                    });
                }
                (1, ClientMessageV2::Authenticate { .. }) => {
                    let connection_id = random_authentication_value().unwrap();
                    let server_finished = create_server_finished_v2(
                        self.session_keys.as_ref().unwrap(),
                        &connection_id,
                        AdapterRole::BrowserHost,
                    )
                    .unwrap();
                    self.queue(ServerMessageV2::Authenticated {
                        protocol_version: AGENT_IPC_PROTOCOL_VERSION_V2.to_owned(),
                        connection_id,
                        role: AdapterRole::BrowserHost,
                        capabilities: AdapterRole::BrowserHost.capabilities().to_vec(),
                        max_frame_bytes: MAX_FRAME_BYTES,
                        max_requests_per_connection: MAX_REQUESTS_PER_CONNECTION,
                        max_history_items: MAX_HISTORY_ITEMS,
                        next_sequence: 1,
                        server_finished,
                    });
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
                        AdapterRole::BrowserHost,
                        BROWSER_HOST_ADAPTER_ID,
                        BROWSER_HOST_ADAPTER_VERSION,
                    )
                    .unwrap();
                    let result = input.with_contract(|contract| {
                        assert_eq!(contract.source.adapter_id, BROWSER_HOST_ADAPTER_ID);
                        assert_eq!(contract.source.surface, SourceSurface::Browser);
                        assert_eq!(
                            contract.source.capture_method,
                            CaptureMethod::BrowserExtension
                        );
                        assert_eq!(contract.prompt, "Build a test fixture");
                        let evaluator = CorePromptEvaluatorV1::new(
                            OfflineRulesScorerV1,
                            SystemCoreClock,
                            CurrentPlatform,
                            [9_u8; 32],
                        )
                        .unwrap();
                        let evaluated = evaluator.evaluate(contract).unwrap();
                        let (event, coaching, identity) = evaluated.into_parts();
                        drop(identity);
                        EvaluationResult::new(event, coaching).unwrap()
                    });
                    let response = ServerMessageV2::authenticated_duplicate(
                        self.session_keys.as_ref().unwrap(),
                        &connection_id,
                        sequence + 1,
                        result,
                    )
                    .unwrap();
                    self.queue(response);
                }
                _ => panic!("unexpected inner agent protocol stage"),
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

    fn configuration() -> HostConfiguration {
        HostConfiguration::new(
            ORIGIN.to_owned(),
            ORIGIN.to_owned(),
            InstallSecret::new(SECRET_BYTES).unwrap(),
        )
        .unwrap()
    }

    fn client_nonce() -> String {
        "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA".to_owned()
    }

    fn hello(origin: &str) -> NativeClientMessage {
        hello_as(origin, ADAPTER_ID, ADAPTER_VERSION)
    }

    fn hello_as(origin: &str, adapter_id: &str, adapter_version: &str) -> NativeClientMessage {
        serde_json::from_value(serde_json::json!({
            "type": "hello",
            "protocol_version": "native-auth.1",
            "extension_origin": origin,
            "adapter_id": adapter_id,
            "adapter_version": adapter_version,
            "client_nonce": client_nonce()
        }))
        .unwrap()
    }

    fn authenticate(
        session: &mut NativeHostSession<TestForwarder>,
        secret: &InstallSecret,
    ) -> String {
        let NativeHostMessage::Challenge {
            challenge_id,
            challenge,
            server_proof,
            ..
        } = session.handle(hello(ORIGIN)).unwrap()
        else {
            panic!("expected challenge")
        };
        let nonce = client_nonce();
        let binding = NativeAuthBinding {
            challenge_id: &challenge_id,
            challenge: &challenge,
            client_nonce: &nonce,
            extension_origin: ORIGIN,
            adapter_id: ADAPTER_ID,
            adapter_version: ADAPTER_VERSION,
        };
        verify_native_server_proof(secret, &binding, &server_proof).unwrap();
        let proof = create_native_client_proof(secret, &binding).unwrap();
        let authenticate = serde_json::from_value(serde_json::json!({
            "type": "authenticate",
            "protocol_version": "native-auth.1",
            "challenge_id": challenge_id,
            "proof": proof
        }))
        .unwrap();
        let NativeHostMessage::Authenticated { connection_id, .. } =
            session.handle(authenticate).unwrap()
        else {
            panic!("expected authenticated")
        };
        connection_id
    }

    fn submit(connection_id: &str, sequence: u64, event_id: &str) -> NativeClientMessage {
        submit_as(connection_id, sequence, event_id, ADAPTER_ID)
    }

    fn submit_as(
        connection_id: &str,
        sequence: u64,
        event_id: &str,
        adapter_id: &str,
    ) -> NativeClientMessage {
        serde_json::from_value(serde_json::json!({
            "type": "submit",
            "protocol_version": "native-auth.1",
            "connection_id": connection_id,
            "sequence": sequence,
            "input": {
                "protocol_version": "phase0.transient.1",
                "event_id": event_id,
                "occurred_at_ms": 1_u64,
                "source": {
                    "family": "browser",
                    "surface": "browser",
                    "adapter_id": adapter_id,
                    "adapter_version": ADAPTER_VERSION,
                    "capture_method": "browser_extension"
                },
                "session_ref": "session-1",
                "prompt": "Build a test fixture"
            }
        }))
        .unwrap()
    }

    #[test]
    fn rejects_launch_origin_not_matching_exact_configuration() {
        let result = HostConfiguration::new(
            ORIGIN.to_owned(),
            "chrome-extension://ponmlkjihgfedcbaponmlkjihgfedcba/".to_owned(),
            InstallSecret::new(SECRET_BYTES).unwrap(),
        );
        assert!(matches!(
            result,
            Err(NativeHostErrorCode::UnauthenticatedAdapter)
        ));
    }

    #[test]
    fn rejects_spoofed_origin_before_issuing_challenge() {
        let mut session = NativeHostSession::new(configuration(), TestForwarder::new());
        assert_eq!(
            session
                .handle(hello(
                    "chrome-extension://ponmlkjihgfedcbaponmlkjihgfedcba/"
                ))
                .unwrap_err(),
            NativeHostErrorCode::UnauthenticatedAdapter
        );
    }

    #[test]
    fn rejects_well_formed_but_wrong_browser_adapter_identity() {
        let mut session = NativeHostSession::new(configuration(), TestForwarder::new());
        assert_eq!(
            session
                .handle(hello_as(
                    ORIGIN,
                    "dev.measurably.other-browser-host",
                    ADAPTER_VERSION,
                ))
                .unwrap_err(),
            NativeHostErrorCode::HandshakeFailed
        );
    }

    #[test]
    fn rejects_well_formed_but_unsupported_browser_adapter_version() {
        let mut session = NativeHostSession::new(configuration(), TestForwarder::new());
        assert_eq!(
            session
                .handle(hello_as(ORIGIN, ADAPTER_ID, "0.3.0"))
                .unwrap_err(),
            NativeHostErrorCode::HandshakeFailed
        );
    }

    #[test]
    fn authenticates_then_forwards_multiple_persistent_frames() {
        let secret = InstallSecret::new(SECRET_BYTES).unwrap();
        let mut session = NativeHostSession::new(configuration(), TestForwarder::new());
        let connection_id = authenticate(&mut session, &secret);

        let first = session
            .handle(submit(
                &connection_id,
                1,
                "33333333-3333-4333-8333-333333333333",
            ))
            .unwrap();
        let duplicate = session
            .handle(submit(
                &connection_id,
                2,
                "33333333-3333-4333-8333-333333333333",
            ))
            .unwrap();
        let NativeHostMessage::Recorded { event_id, coaching } = first else {
            panic!("expected recorded")
        };
        let NativeHostMessage::DuplicateAccepted {
            event_id: duplicate_event_id,
            coaching: duplicate_coaching,
        } = duplicate
        else {
            panic!("expected duplicate")
        };
        assert_eq!(duplicate_event_id, event_id);
        assert_eq!(duplicate_coaching, coaching);
        let receipt = serde_json::to_string(&NativeHostMessage::DuplicateAccepted {
            event_id: duplicate_event_id,
            coaching: duplicate_coaching,
        })
        .unwrap();
        assert!(!receipt.contains("Build a test fixture"));
        assert!(!receipt.contains("session-1"));
        assert!(receipt.contains("improve.context_engineering"));
    }

    #[test]
    fn browser_host_forwarder_authenticates_agent_v2_without_live_resources() {
        let mut stream = MockAgentStream::new();
        let client = authenticate_agent(&mut stream, SECRET_BYTES).unwrap();
        let mut forwarder = AgentCoreForwarder { stream, client };
        let NativeClientMessage::Submit { input, .. } = submit(
            "unused-outer-connection",
            1,
            "88888888-8888-4888-8888-888888888888",
        ) else {
            panic!("expected submit")
        };
        let CoreForwardOutcome::DuplicateAccepted { event_id, coaching } =
            forwarder.forward(&input).unwrap()
        else {
            panic!("expected duplicate acknowledgement")
        };
        assert_eq!(event_id, "88888888-8888-4888-8888-888888888888");
        assert!(coaching.overall <= 100);
        assert!(!coaching.recommendation_template_ids.is_empty());
        assert!(forwarder.stream.outgoing.is_empty());
    }

    #[cfg(not(feature = "insecure-dev-bootstrap"))]
    #[test]
    fn production_startup_stays_closed_before_core_connection_without_safe_pairing() {
        assert!(matches!(
            load_runtime_configuration(),
            Err(NativeHostErrorCode::UnauthenticatedAdapter)
        ));
    }

    #[test]
    fn rejects_replayed_sequence_and_closes_session() {
        let secret = InstallSecret::new(SECRET_BYTES).unwrap();
        let mut session = NativeHostSession::new(configuration(), TestForwarder::new());
        let connection_id = authenticate(&mut session, &secret);
        session
            .handle(submit(
                &connection_id,
                1,
                "33333333-3333-4333-8333-333333333333",
            ))
            .unwrap();
        assert_eq!(
            session
                .handle(submit(
                    &connection_id,
                    1,
                    "44444444-4444-4444-8444-444444444444",
                ))
                .unwrap_err(),
            NativeHostErrorCode::ReplayDetected
        );
    }

    #[test]
    fn authenticated_adapter_cannot_spoof_another_source_identity() {
        let secret = InstallSecret::new(SECRET_BYTES).unwrap();
        let mut session = NativeHostSession::new(configuration(), TestForwarder::new());
        let connection_id = authenticate(&mut session, &secret);
        assert_eq!(
            session
                .handle(submit_as(
                    &connection_id,
                    1,
                    "55555555-5555-4555-8555-555555555555",
                    "dev.measurably.other-adapter",
                ))
                .unwrap_err(),
            NativeHostErrorCode::InvalidEvent
        );
    }

    #[test]
    fn failed_proof_consumes_challenge() {
        let mut session = NativeHostSession::new(configuration(), TestForwarder::new());
        let NativeHostMessage::Challenge { challenge_id, .. } =
            session.handle(hello(ORIGIN)).unwrap()
        else {
            panic!("expected challenge")
        };
        let bad_auth: NativeClientMessage = serde_json::from_value(serde_json::json!({
            "type": "authenticate",
            "protocol_version": "native-auth.1",
            "challenge_id": challenge_id,
            "proof": "not-a-valid-proof"
        }))
        .unwrap();
        assert_eq!(
            session.handle(bad_auth).unwrap_err(),
            NativeHostErrorCode::HandshakeFailed
        );

        let replay: NativeClientMessage = serde_json::from_value(serde_json::json!({
            "type": "authenticate",
            "protocol_version": "native-auth.1",
            "challenge_id": "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
            "proof": "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"
        }))
        .unwrap();
        assert_eq!(
            session.handle(replay).unwrap_err(),
            NativeHostErrorCode::ReplayDetected
        );
    }

    #[test]
    fn expired_challenge_is_rejected() {
        let mut session = NativeHostSession::new(configuration(), TestForwarder::new())
            .with_challenge_ttl(Duration::ZERO);
        let NativeHostMessage::Challenge { challenge_id, .. } =
            session.handle(hello(ORIGIN)).unwrap()
        else {
            panic!("expected challenge")
        };
        let auth: NativeClientMessage = serde_json::from_value(serde_json::json!({
            "type": "authenticate",
            "protocol_version": "native-auth.1",
            "challenge_id": challenge_id,
            "proof": "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"
        }))
        .unwrap();
        assert_eq!(
            session.handle(auth).unwrap_err(),
            NativeHostErrorCode::ChallengeExpired
        );
    }

    #[test]
    fn rejects_oversized_frame_before_reading_body() {
        let input = ((MAX_NATIVE_MESSAGE_BYTES + 1) as u32).to_ne_bytes();
        assert_eq!(
            read_frame(&mut input.as_slice()).unwrap_err(),
            NativeHostErrorCode::PayloadTooLarge
        );
    }

    #[test]
    fn serialized_errors_contain_only_stable_code() {
        let response = NativeHostMessage::Error {
            code: NativeHostErrorCode::HandshakeFailed,
        };
        let json = serde_json::to_value(response).unwrap();
        assert_eq!(
            json,
            serde_json::json!({"type": "error", "code": "handshake_failed"})
        );
        assert_eq!(
            startup_error(NativeHostErrorCode::UnsupportedPlatform),
            serde_json::json!({"status":"error", "code":"unsupported_platform"})
        );
    }

    #[test]
    fn browser_handshake_hmac_has_a_cross_runtime_golden_vector() {
        let secret = InstallSecret::new(SECRET_BYTES).unwrap();
        let binding = NativeAuthBinding {
            challenge_id: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
            challenge: "AQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQE",
            client_nonce: "AgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgI",
            extension_origin: ORIGIN,
            adapter_id: ADAPTER_ID,
            adapter_version: ADAPTER_VERSION,
        };

        assert_eq!(
            create_native_client_proof(&secret, &binding).unwrap(),
            "JmqmoFgmRFfEQVqTI5ENzq26xtwuK51GAoohQyLRTRI"
        );
        assert_eq!(
            create_native_server_proof(&secret, &binding).unwrap(),
            "7idKpVQGmtn1AUIpXBHsolrU6hiAXO__9qbl3SSVnOA"
        );
    }
}
