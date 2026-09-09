//! Persistent-agent composition boundary.
//!
//! This library owns the encrypted event store and keeps adapter-authentication
//! material for authenticated local IPC. Callers must provision the database
//! key and at least one exact adapter key before startup; this layer never
//! creates credentials or selects a fallback.

use std::{
    collections::HashMap,
    io::{Read, Write},
    path::Path,
    time::{Duration, Instant},
};

use measurably_contracts::{PromptEvaluatedEventV1, PromptInput, validate_adapter_identity};
use measurably_core::{
    CoreCanonicalAesEvaluatorV1, CoreEvaluationError, CorePromptEvaluatorV1, CurrentPlatform,
    OfflineRulesScorerV1, SystemCoreClock,
};
#[cfg(test)]
use measurably_ipc::{
    AGENT_IPC_PROTOCOL_VERSION, ClientMessage, ComponentStatus, ErrorCode, ServerMessage,
    create_server_authentication_proof, verify_authentication_proof,
};
use measurably_ipc::{
    AGENT_IPC_PROTOCOL_VERSION_V2, AdapterRole, AuthenticationBinding, ClientMessageV2,
    ErrorCodeV2, EvaluationResult, HistoryPage, IpcError, MAX_FRAME_BYTES,
    MAX_REQUESTS_PER_CONNECTION, ServerMessageV2, SessionKeysV2,
    create_server_authentication_proof_v2, create_server_finished_v2,
    derive_session_encryption_key_v2, open_sealed_prompt_input_v2, random_authentication_value,
    read_client_message_v2, verify_authentication_proof_v2,
    verify_client_request_authentication_v2, write_server_message_v2,
};
use measurably_keystore::{AdapterIdentity, KeyMaterial, KeyStore, KeyStoreError, SecretPurpose};
#[cfg(test)]
use measurably_store::AppendOutcome;
use measurably_store::{IdempotentAppendOutcome, Store, StoreError};
use thiserror::Error;

#[cfg(any(target_os = "macos", target_os = "linux"))]
mod database_path;

#[cfg(target_os = "windows")]
#[path = "database_path_windows.rs"]
mod database_path;

const CHALLENGE_TTL: Duration = Duration::from_secs(30);

#[derive(Debug, Error, PartialEq, Eq)]
pub enum PersistentAgentError {
    #[error("required SQLCipher key is not provisioned")]
    SqlCipherKeyMissing,
    #[error("no allowlisted adapter-authentication key is provisioned")]
    AdapterAuthenticationKeysMissing,
    #[error("required measurement-identity key is not provisioned")]
    MeasurementIdentityKeyMissing,
    #[error("credential store is unavailable")]
    KeyStore(#[from] KeyStoreError),
    #[error("encrypted event store is unavailable")]
    Store(#[from] StoreError),
    #[error("local evaluation core is unavailable")]
    Core(#[from] CoreEvaluationError),
    #[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux"))]
    #[error("database path is unsafe or unavailable")]
    DatabasePath,
}

#[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux"))]
impl From<database_path::DatabasePathError> for PersistentAgentError {
    fn from(_: database_path::DatabasePathError) -> Self {
        Self::DatabasePath
    }
}

#[derive(Debug, Error, PartialEq, Eq)]
pub enum AgentServiceError {
    #[error("the local IPC transport failed")]
    Transport,
}

#[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux"))]
#[derive(Debug, Error)]
pub enum PersistentAgentServiceOpenError {
    #[error("the database path is unsafe or unavailable")]
    DatabasePath,
    #[error("the per-user service endpoint is unavailable")]
    Endpoint(#[from] measurably_platform::local_ipc::LocalIpcError),
    #[cfg(target_os = "windows")]
    #[error("the endpoint-discovery capability is unavailable")]
    EndpointCapabilityMissing,
    #[cfg(target_os = "windows")]
    #[error("the singleton-service lease capability is unavailable")]
    ServiceLeaseMissing,
    #[cfg(target_os = "windows")]
    #[error("the operating-system credential store is unavailable")]
    KeyStore(#[from] KeyStoreError),
    #[error("the persistent agent is unavailable")]
    Agent(#[from] PersistentAgentError),
}

#[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux"))]
impl From<database_path::DatabasePathError> for PersistentAgentServiceOpenError {
    fn from(_: database_path::DatabasePathError) -> Self {
        Self::DatabasePath
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ComponentHealth {
    Ready,
}

/// Content-free status for the composition layer. The executable hosts this
/// library only through its explicit authenticated `serve` command.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct PersistentAgentHealth {
    pub encrypted_store: ComponentHealth,
    pub adapter_authentication: ComponentHealth,
}

/// Process-local owner of the single-writer store and per-adapter credentials.
///
/// Each adapter key deliberately stays wrapped in [`KeyMaterial`], which
/// zeroizes on drop and does not implement `Debug`, `Clone`, or serialization.
pub struct PersistentAgent {
    store: Store,
    evaluator: CorePromptEvaluatorV1<OfflineRulesScorerV1, SystemCoreClock, CurrentPlatform>,
    canonical_aes_evaluator: CoreCanonicalAesEvaluatorV1<SystemCoreClock, CurrentPlatform>,
    adapter_authentication: AdapterAuthenticationKeys,
}

/// In-memory view of only the closed first-party adapter credential set.
/// Missing entries remain unavailable; there is no shared or fallback key.
struct AdapterAuthenticationKeys {
    by_identity: HashMap<AdapterIdentity, KeyMaterial>,
}

enum AgentEvaluationOutcome {
    Inserted {
        event: Box<PromptEvaluatedEventV1>,
        coaching: measurably_contracts::CoachingResultV1,
    },
    DuplicateAccepted {
        event: Box<PromptEvaluatedEventV1>,
        coaching: measurably_contracts::CoachingResultV1,
    },
    IdempotencyConflict,
}

impl AdapterAuthenticationKeys {
    fn load(key_store: &(impl KeyStore + ?Sized)) -> Result<Self, KeyStoreError> {
        let mut by_identity = HashMap::new();
        for identity in AdapterIdentity::ALL {
            if let Some(material) =
                key_store.load(SecretPurpose::AdapterAuthentication(identity))?
            {
                by_identity.insert(identity, material);
            }
        }
        Ok(Self { by_identity })
    }

    fn is_empty(&self) -> bool {
        self.by_identity.is_empty()
    }

    fn get(&self, identity: AdapterIdentity) -> Option<&KeyMaterial> {
        self.by_identity.get(&identity)
    }
}

/// Local service composition that acquires the platform-owned singleton lease
/// before opening the database. The listener and sole mutable writer then
/// share one lifetime and cannot be separated accidentally.
#[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux"))]
pub struct PersistentAgentService {
    agent: PersistentAgent,
    listener: measurably_platform::local_ipc::UserScopedListener,
}

#[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux"))]
impl PersistentAgentService {
    #[cfg(any(target_os = "macos", target_os = "linux"))]
    pub fn open_default(
        database_path: impl AsRef<Path>,
        key_store: &(impl KeyStore + ?Sized),
    ) -> Result<Self, PersistentAgentServiceOpenError> {
        database_path::preflight(database_path.as_ref())?;
        let listener = measurably_platform::local_ipc::UserScopedUnixListener::bind_default()?;
        let agent = PersistentAgent::open(database_path, key_store)?;
        Ok(Self { agent, listener })
    }

    #[cfg(target_os = "windows")]
    pub fn open_default(
        database_path: impl AsRef<Path>,
        key_store: &(impl KeyStore + ?Sized),
    ) -> Result<Self, PersistentAgentServiceOpenError> {
        database_path::preflight(database_path.as_ref())?;
        let (endpoint, service_lease) = windows_service_credentials(key_store)?;
        let listener = endpoint.expose(|endpoint| {
            service_lease.expose(|service_lease| {
                measurably_platform::local_ipc::UserScopedListener::bind_default(
                    endpoint,
                    service_lease,
                )
            })
        })?;
        let agent = PersistentAgent::open(database_path, key_store)?;
        Ok(Self { agent, listener })
    }

    /// Isolated-root constructor for package and integration tests. Production
    /// startup must use `open_default` so endpoint selection is platform-owned.
    #[cfg(all(test, any(target_os = "macos", target_os = "linux")))]
    fn open_in(
        runtime_root: impl AsRef<Path>,
        database_path: impl AsRef<Path>,
        key_store: &(impl KeyStore + ?Sized),
    ) -> Result<Self, PersistentAgentServiceOpenError> {
        database_path::preflight(database_path.as_ref())?;
        let listener =
            measurably_platform::local_ipc::UserScopedUnixListener::bind_in(runtime_root)?;
        let agent = PersistentAgent::open(database_path, key_store)?;
        Ok(Self { agent, listener })
    }

    #[cfg(any(target_os = "macos", target_os = "linux"))]
    pub fn socket_path(&self) -> &Path {
        self.listener.socket_path()
    }

    pub fn serve_next(&mut self) -> Result<(), AgentServiceError> {
        self.agent.serve_next_connection(&self.listener)
    }

    /// Enables polling in the executable so SIGINT/SIGTERM can be observed
    /// without racing a blocking `accept`. Connection I/O remains bounded by
    /// platform timeouts.
    pub fn set_nonblocking(&self, nonblocking: bool) -> Result<(), AgentServiceError> {
        self.listener
            .set_nonblocking(nonblocking)
            .map_err(|_| AgentServiceError::Transport)
    }

    /// Serves one pending peer when the listener is nonblocking. `false` means
    /// the listener is idle and is not an error. Connection-scoped failures
    /// close only that peer; an accept failure still stops the service loop.
    pub fn try_serve_next(&mut self) -> Result<bool, AgentServiceError> {
        let Some(mut stream) = self
            .listener
            .try_accept()
            .map_err(|_| AgentServiceError::Transport)?
        else {
            return Ok(false);
        };
        let _ = self.agent.serve_connection_v2(&mut stream);
        Ok(true)
    }
}

#[cfg(target_os = "windows")]
fn windows_service_credentials(
    key_store: &(impl KeyStore + ?Sized),
) -> Result<(KeyMaterial, KeyMaterial), PersistentAgentServiceOpenError> {
    let endpoint = key_store
        .load(SecretPurpose::IpcEndpointCapability)?
        .ok_or(PersistentAgentServiceOpenError::EndpointCapabilityMissing)?;
    let service_lease = key_store
        .load(SecretPurpose::IpcServiceLease)?
        .ok_or(PersistentAgentServiceOpenError::ServiceLeaseMissing)?;
    Ok((endpoint, service_lease))
}

impl PersistentAgent {
    /// Opens an encrypted store using already-provisioned credential material.
    ///
    /// The database credential and closed adapter credential set are loaded
    /// before the database is opened, so missing adapter authentication cannot
    /// create or mutate a database. This method intentionally calls only
    /// [`KeyStore::load`] and never creates credentials during service startup.
    pub(crate) fn open(
        path: impl AsRef<Path>,
        key_store: &(impl KeyStore + ?Sized),
    ) -> Result<Self, PersistentAgentError> {
        let sqlcipher = key_store
            .load(SecretPurpose::SqlCipher)?
            .ok_or(PersistentAgentError::SqlCipherKeyMissing)?;
        let adapter_authentication = AdapterAuthenticationKeys::load(key_store)?;
        if adapter_authentication.is_empty() {
            return Err(PersistentAgentError::AdapterAuthenticationKeysMissing);
        }
        let measurement_identity = key_store
            .load(SecretPurpose::MeasurementIdentity)?
            .ok_or(PersistentAgentError::MeasurementIdentityKeyMissing)?;

        #[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux"))]
        database_path::prepare(path.as_ref())?;
        let store = sqlcipher.expose(|key| Store::open(path.as_ref(), key))?;
        #[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux"))]
        database_path::preflight(path.as_ref())?;
        let (evaluator, canonical_aes_evaluator) = measurement_identity.expose(|key| {
            Ok::<_, CoreEvaluationError>((
                CorePromptEvaluatorV1::new(
                    OfflineRulesScorerV1,
                    SystemCoreClock,
                    CurrentPlatform,
                    key,
                )?,
                CoreCanonicalAesEvaluatorV1::new(SystemCoreClock, CurrentPlatform, key)?,
            ))
        })?;
        Ok(Self {
            store,
            evaluator,
            canonical_aes_evaluator,
            adapter_authentication,
        })
    }

    #[cfg(test)]
    fn append(
        &mut self,
        event: &PromptEvaluatedEventV1,
    ) -> Result<AppendOutcome, PersistentAgentError> {
        Ok(self.store.append(event)?)
    }

    #[cfg(test)]
    fn history(
        &self,
        requested_limit: usize,
    ) -> Result<Vec<PromptEvaluatedEventV1>, PersistentAgentError> {
        Ok(self.store.history(requested_limit)?)
    }

    pub(crate) fn health(&self) -> Result<PersistentAgentHealth, PersistentAgentError> {
        self.store.cipher_integrity_check()?;
        Ok(PersistentAgentHealth {
            encrypted_store: ComponentHealth::Ready,
            adapter_authentication: ComponentHealth::Ready,
        })
    }

    fn evaluate_prompt(
        &mut self,
        input: &PromptInput,
        role: AdapterRole,
    ) -> Result<AgentEvaluationOutcome, PersistentAgentError> {
        let evaluation = if matches!(role, AdapterRole::ClaudeHook | AdapterRole::CodexHook) {
            self.canonical_aes_evaluator.evaluate(input)?
        } else {
            self.evaluator.evaluate(input)?
        };
        match self
            .store
            .append_idempotent(evaluation.event(), evaluation.input_identity())?
        {
            IdempotentAppendOutcome::Inserted => {
                let (event, coaching, _) = evaluation.into_parts();
                Ok(AgentEvaluationOutcome::Inserted {
                    event: Box::new(event),
                    coaching,
                })
            }
            IdempotentAppendOutcome::DuplicateAccepted(event) => {
                let coaching = measurably_core::content_free_coaching_for_event(&event)
                    .map_err(|_| StoreError::InvalidEvent)?;
                Ok(AgentEvaluationOutcome::DuplicateAccepted { event, coaching })
            }
            IdempotentAppendOutcome::IdempotencyConflict => {
                Ok(AgentEvaluationOutcome::IdempotencyConflict)
            }
        }
    }

    /// Serves one already peer-verified local connection synchronously. Holding
    /// `&mut self` across the session prevents concurrent access to the sole
    /// SQLCipher writer.
    #[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux"))]
    fn serve_next_connection(
        &mut self,
        listener: &measurably_platform::local_ipc::UserScopedListener,
    ) -> Result<(), AgentServiceError> {
        let mut stream = listener
            .accept()
            .map_err(|_| AgentServiceError::Transport)?;
        self.serve_connection_v2(&mut stream)
    }

    fn serve_connection_v2(
        &mut self,
        stream: &mut (impl Read + Write),
    ) -> Result<(), AgentServiceError> {
        let mut session = AgentSessionV2::new(self);
        loop {
            let message = match read_client_message_v2(stream) {
                Ok(Some(message)) => message,
                Ok(None) => return Ok(()),
                Err(error) => {
                    let code = match error {
                        IpcError::PayloadTooLarge => ErrorCodeV2::PayloadTooLarge,
                        _ => ErrorCodeV2::InvalidFrame,
                    };
                    let _ = write_server_message_v2(stream, &ServerMessageV2::Error { code });
                    return Err(AgentServiceError::Transport);
                }
            };
            let response = session.handle(message);
            let close = matches!(
                response,
                ServerMessageV2::Error { .. } | ServerMessageV2::AuthenticatedError { .. }
            );
            write_server_message_v2(stream, &response).map_err(|_| AgentServiceError::Transport)?;
            if close {
                return Ok(());
            }
        }
    }
}

enum SessionStateV2 {
    AwaitingHello,
    Challenge {
        challenge_id: String,
        challenge: String,
        client_nonce: String,
        adapter_identity: AdapterIdentity,
        adapter_version: String,
        role: AdapterRole,
        issued_at: Instant,
    },
    Authenticated {
        connection_id: String,
        next_sequence: u64,
        requests_consumed: u16,
        adapter_identity: AdapterIdentity,
        adapter_version: String,
        role: AdapterRole,
        session_keys: SessionKeysV2,
    },
    Closed,
}

struct AgentSessionV2<'a> {
    agent: &'a mut PersistentAgent,
    state: SessionStateV2,
    challenge_ttl: Duration,
}

impl<'a> AgentSessionV2<'a> {
    fn new(agent: &'a mut PersistentAgent) -> Self {
        Self {
            agent,
            state: SessionStateV2::AwaitingHello,
            challenge_ttl: CHALLENGE_TTL,
        }
    }

    fn handle(&mut self, message: ClientMessageV2) -> ServerMessageV2 {
        let error_context = message.authenticated_metadata().map(|metadata| {
            (
                metadata.protocol_version.to_owned(),
                metadata.connection_id.to_owned(),
                metadata.sequence,
            )
        });
        match self.try_handle(message) {
            Ok(response) => response,
            Err(code) => {
                let authenticated_error = match (&self.state, error_context) {
                    (
                        SessionStateV2::Authenticated {
                            connection_id,
                            session_keys,
                            ..
                        },
                        Some((protocol_version, supplied_connection_id, sequence)),
                    ) if protocol_version == AGENT_IPC_PROTOCOL_VERSION_V2
                        && supplied_connection_id == *connection_id =>
                    {
                        sequence.checked_add(1).and_then(|next_sequence| {
                            ServerMessageV2::authenticated_error(
                                session_keys,
                                connection_id,
                                next_sequence,
                                code,
                            )
                            .ok()
                        })
                    }
                    _ => None,
                };
                self.state = SessionStateV2::Closed;
                authenticated_error.unwrap_or(ServerMessageV2::Error { code })
            }
        }
    }

    fn try_handle(&mut self, message: ClientMessageV2) -> Result<ServerMessageV2, ErrorCodeV2> {
        match message {
            ClientMessageV2::Hello {
                protocol_version,
                adapter_id,
                adapter_version,
                client_nonce,
            } => self.hello(protocol_version, adapter_id, adapter_version, client_nonce),
            ClientMessageV2::Authenticate {
                protocol_version,
                challenge_id,
                proof,
            } => self.authenticate(protocol_version, challenge_id, proof),
            request => self.authenticated_request(request),
        }
    }

    fn hello(
        &mut self,
        protocol_version: String,
        adapter_id: String,
        adapter_version: String,
        client_nonce: String,
    ) -> Result<ServerMessageV2, ErrorCodeV2> {
        if !matches!(self.state, SessionStateV2::AwaitingHello) {
            return Err(ErrorCodeV2::ReplayDetected);
        }
        if protocol_version != AGENT_IPC_PROTOCOL_VERSION_V2 {
            return Err(ErrorCodeV2::UnsupportedContract);
        }
        let role = AdapterRole::from_adapter_id(&adapter_id)
            .map_err(|_| ErrorCodeV2::UnauthenticatedAdapter)?;
        let adapter_identity = AdapterIdentity::try_from(adapter_id.as_str())
            .map_err(|_| ErrorCodeV2::UnauthenticatedAdapter)?;
        if adapter_identity.adapter_id() != role.adapter_id()
            || adapter_version != role.supported_version()
            || validate_adapter_identity(adapter_identity.adapter_id(), &adapter_version).is_err()
            || measurably_ipc::validate_authentication_value(&client_nonce).is_err()
        {
            return Err(ErrorCodeV2::HandshakeFailed);
        }
        let key = self
            .agent
            .adapter_authentication
            .get(adapter_identity)
            .ok_or(ErrorCodeV2::UnauthenticatedAdapter)?;
        let challenge_id =
            random_authentication_value().map_err(|_| ErrorCodeV2::HandshakeFailed)?;
        let challenge = random_authentication_value().map_err(|_| ErrorCodeV2::HandshakeFailed)?;
        let binding = AuthenticationBinding {
            challenge_id: &challenge_id,
            challenge: &challenge,
            client_nonce: &client_nonce,
            adapter_id: adapter_identity.adapter_id(),
            adapter_version: &adapter_version,
        };
        let server_proof = key
            .expose(|secret| create_server_authentication_proof_v2(secret, &binding))
            .map_err(|_| ErrorCodeV2::HandshakeFailed)?;
        self.state = SessionStateV2::Challenge {
            challenge_id: challenge_id.clone(),
            challenge: challenge.clone(),
            client_nonce,
            adapter_identity,
            adapter_version,
            role,
            issued_at: Instant::now(),
        };
        Ok(ServerMessageV2::Challenge {
            protocol_version: AGENT_IPC_PROTOCOL_VERSION_V2.to_owned(),
            challenge_id,
            challenge,
            server_proof,
            expires_in_ms: self.challenge_ttl.as_millis() as u64,
        })
    }

    fn authenticate(
        &mut self,
        protocol_version: String,
        supplied_challenge_id: String,
        proof: String,
    ) -> Result<ServerMessageV2, ErrorCodeV2> {
        if protocol_version != AGENT_IPC_PROTOCOL_VERSION_V2 {
            return Err(ErrorCodeV2::UnsupportedContract);
        }
        let previous = std::mem::replace(&mut self.state, SessionStateV2::Closed);
        let SessionStateV2::Challenge {
            challenge_id,
            challenge,
            client_nonce,
            adapter_identity,
            adapter_version,
            role,
            issued_at,
        } = previous
        else {
            return Err(ErrorCodeV2::ReplayDetected);
        };
        if issued_at.elapsed() >= self.challenge_ttl {
            return Err(ErrorCodeV2::ChallengeExpired);
        }
        if supplied_challenge_id != challenge_id {
            return Err(ErrorCodeV2::HandshakeFailed);
        }
        let binding = AuthenticationBinding {
            challenge_id: &challenge_id,
            challenge: &challenge,
            client_nonce: &client_nonce,
            adapter_id: adapter_identity.adapter_id(),
            adapter_version: &adapter_version,
        };
        let session_keys = self
            .agent
            .adapter_authentication
            .get(adapter_identity)
            .ok_or(ErrorCodeV2::UnauthenticatedAdapter)?
            .expose(|secret| {
                verify_authentication_proof_v2(secret, &binding, &proof)?;
                derive_session_encryption_key_v2(secret, &binding)
            })
            .map_err(|_| ErrorCodeV2::HandshakeFailed)?;

        let connection_id =
            random_authentication_value().map_err(|_| ErrorCodeV2::HandshakeFailed)?;
        let server_finished = create_server_finished_v2(&session_keys, &connection_id, role)
            .map_err(|_| ErrorCodeV2::HandshakeFailed)?;
        self.state = SessionStateV2::Authenticated {
            connection_id: connection_id.clone(),
            next_sequence: 1,
            requests_consumed: 0,
            adapter_identity,
            adapter_version,
            role,
            session_keys,
        };
        Ok(ServerMessageV2::Authenticated {
            protocol_version: AGENT_IPC_PROTOCOL_VERSION_V2.to_owned(),
            connection_id,
            role,
            capabilities: role.capabilities().to_vec(),
            max_frame_bytes: MAX_FRAME_BYTES,
            max_requests_per_connection: MAX_REQUESTS_PER_CONNECTION,
            max_history_items: measurably_ipc::MAX_HISTORY_ITEMS,
            next_sequence: 1,
            server_finished,
        })
    }

    fn authenticated_request(
        &mut self,
        request: ClientMessageV2,
    ) -> Result<ServerMessageV2, ErrorCodeV2> {
        let metadata = request
            .authenticated_metadata()
            .ok_or(ErrorCodeV2::UnauthenticatedAdapter)?;
        let request_sequence = metadata.sequence;
        let SessionStateV2::Authenticated {
            connection_id,
            next_sequence,
            requests_consumed,
            adapter_identity,
            adapter_version,
            role,
            session_keys,
        } = &mut self.state
        else {
            return Err(ErrorCodeV2::UnauthenticatedAdapter);
        };
        if metadata.protocol_version != AGENT_IPC_PROTOCOL_VERSION_V2 {
            return Err(ErrorCodeV2::UnsupportedContract);
        }
        if !role.permits(metadata.capability) {
            return Err(ErrorCodeV2::CapabilityDenied);
        }
        request
            .validate_for_authenticated_adapter(
                adapter_identity.adapter_id(),
                adapter_version.as_str(),
            )
            .map_err(|error| match error {
                IpcError::InvalidAdapterIdentity => ErrorCodeV2::UnauthenticatedAdapter,
                IpcError::PayloadTooLarge => ErrorCodeV2::PayloadTooLarge,
                _ => ErrorCodeV2::InvalidRequest,
            })?;
        if metadata.connection_id != connection_id || metadata.sequence != *next_sequence {
            return Err(ErrorCodeV2::ReplayDetected);
        }
        verify_client_request_authentication_v2(&request, session_keys)
            .map_err(|_| ErrorCodeV2::InvalidRequest)?;
        if *requests_consumed >= MAX_REQUESTS_PER_CONNECTION {
            return Err(ErrorCodeV2::SessionLimitReached);
        }
        let response_sequence = next_sequence
            .checked_add(1)
            .ok_or(ErrorCodeV2::ReplayDetected)?;
        *next_sequence = response_sequence;
        *requests_consumed += 1;

        match request {
            ClientMessageV2::Health { .. } => {
                self.agent
                    .health()
                    .map_err(|_| ErrorCodeV2::CoreUnavailable)?;
                ServerMessageV2::authenticated_health(
                    session_keys,
                    connection_id,
                    response_sequence,
                )
                .map_err(|_| ErrorCodeV2::CoreUnavailable)
            }
            ClientMessageV2::Evaluate { sealed, .. } => {
                let input = open_sealed_prompt_input_v2(
                    sealed,
                    session_keys,
                    connection_id,
                    request_sequence,
                    *role,
                    adapter_identity.adapter_id(),
                    adapter_version,
                )
                .map_err(|_| ErrorCodeV2::InvalidRequest)?;
                match input.with_contract(|input| self.agent.evaluate_prompt(input, *role)) {
                    Ok(AgentEvaluationOutcome::Inserted { event, coaching }) => {
                        let result = EvaluationResult::new(*event, coaching)
                            .map_err(|_| ErrorCodeV2::CoreUnavailable)?;
                        ServerMessageV2::authenticated_evaluated(
                            session_keys,
                            connection_id,
                            response_sequence,
                            result,
                        )
                        .map_err(|_| ErrorCodeV2::CoreUnavailable)
                    }
                    Ok(AgentEvaluationOutcome::DuplicateAccepted { event, coaching }) => {
                        let result = EvaluationResult::new(*event, coaching)
                            .map_err(|_| ErrorCodeV2::CoreUnavailable)?;
                        ServerMessageV2::authenticated_duplicate(
                            session_keys,
                            connection_id,
                            response_sequence,
                            result,
                        )
                        .map_err(|_| ErrorCodeV2::CoreUnavailable)
                    }
                    Ok(AgentEvaluationOutcome::IdempotencyConflict) => {
                        Err(ErrorCodeV2::IdempotencyConflict)
                    }
                    Err(_) => Err(ErrorCodeV2::CoreUnavailable),
                }
            }
            ClientMessageV2::History { limit, .. } => {
                let events = self
                    .agent
                    .store
                    .history(usize::from(limit))
                    .map_err(|_| ErrorCodeV2::CoreUnavailable)?;
                let page = HistoryPage::new(events).map_err(|_| ErrorCodeV2::CoreUnavailable)?;
                ServerMessageV2::authenticated_history(
                    session_keys,
                    connection_id,
                    response_sequence,
                    page,
                )
                .map_err(|_| ErrorCodeV2::CoreUnavailable)
            }
            ClientMessageV2::Hello { .. } | ClientMessageV2::Authenticate { .. } => {
                Err(ErrorCodeV2::ReplayDetected)
            }
        }
    }
}

#[cfg(test)]
enum SessionState {
    AwaitingHello,
    Challenge {
        challenge_id: String,
        challenge: String,
        client_nonce: String,
        adapter_identity: AdapterIdentity,
        adapter_version: String,
        issued_at: Instant,
    },
    Authenticated {
        connection_id: String,
        next_sequence: u64,
        requests_consumed: u16,
    },
    Closed,
}

#[cfg(test)]
struct AgentSession<'a> {
    agent: &'a mut PersistentAgent,
    state: SessionState,
    challenge_ttl: Duration,
}

#[cfg(test)]
impl<'a> AgentSession<'a> {
    fn new(agent: &'a mut PersistentAgent) -> Self {
        Self {
            agent,
            state: SessionState::AwaitingHello,
            challenge_ttl: CHALLENGE_TTL,
        }
    }

    #[cfg(test)]
    fn with_challenge_ttl(mut self, challenge_ttl: Duration) -> Self {
        self.challenge_ttl = challenge_ttl;
        self
    }

    fn handle(&mut self, message: ClientMessage) -> ServerMessage {
        match self.try_handle(message) {
            Ok(response) => response,
            Err(code) => {
                self.state = SessionState::Closed;
                ServerMessage::Error { code }
            }
        }
    }

    fn try_handle(&mut self, message: ClientMessage) -> Result<ServerMessage, ErrorCode> {
        match message {
            ClientMessage::Hello {
                protocol_version,
                adapter_id,
                adapter_version,
                client_nonce,
            } => self.hello(protocol_version, adapter_id, adapter_version, client_nonce),
            ClientMessage::Authenticate {
                protocol_version,
                challenge_id,
                proof,
            } => self.authenticate(protocol_version, challenge_id, proof),
            ClientMessage::Health {
                protocol_version,
                connection_id,
                sequence,
            } => {
                let next_sequence =
                    self.consume_authenticated_request(protocol_version, connection_id, sequence)?;
                self.agent
                    .health()
                    .map_err(|_| ErrorCode::CoreUnavailable)?;
                Ok(ServerMessage::Health {
                    encrypted_store: ComponentStatus::Ready,
                    adapter_authentication: ComponentStatus::Ready,
                    next_sequence,
                })
            }
        }
    }

    fn hello(
        &mut self,
        protocol_version: String,
        adapter_id: String,
        adapter_version: String,
        client_nonce: String,
    ) -> Result<ServerMessage, ErrorCode> {
        if !matches!(self.state, SessionState::AwaitingHello) {
            return Err(ErrorCode::ReplayDetected);
        }
        if protocol_version != AGENT_IPC_PROTOCOL_VERSION {
            return Err(ErrorCode::UnsupportedContract);
        }
        let adapter_identity = AdapterIdentity::try_from(adapter_id.as_str())
            .map_err(|_| ErrorCode::UnauthenticatedAdapter)?;
        if validate_adapter_identity(adapter_identity.adapter_id(), &adapter_version).is_err()
            || measurably_ipc::validate_authentication_value(&client_nonce).is_err()
        {
            return Err(ErrorCode::HandshakeFailed);
        }
        let adapter_authentication = self
            .agent
            .adapter_authentication
            .get(adapter_identity)
            .ok_or(ErrorCode::UnauthenticatedAdapter)?;
        let challenge_id = random_authentication_value().map_err(|_| ErrorCode::HandshakeFailed)?;
        let challenge = random_authentication_value().map_err(|_| ErrorCode::HandshakeFailed)?;
        let binding = AuthenticationBinding {
            challenge_id: &challenge_id,
            challenge: &challenge,
            client_nonce: &client_nonce,
            adapter_id: adapter_identity.adapter_id(),
            adapter_version: &adapter_version,
        };
        let server_proof = adapter_authentication
            .expose(|secret| create_server_authentication_proof(secret, &binding))
            .map_err(|_| ErrorCode::HandshakeFailed)?;
        self.state = SessionState::Challenge {
            challenge_id: challenge_id.clone(),
            challenge: challenge.clone(),
            client_nonce,
            adapter_identity,
            adapter_version,
            issued_at: Instant::now(),
        };
        Ok(ServerMessage::Challenge {
            protocol_version: AGENT_IPC_PROTOCOL_VERSION.to_owned(),
            challenge_id,
            challenge,
            server_proof,
            expires_in_ms: self.challenge_ttl.as_millis() as u64,
        })
    }

    fn authenticate(
        &mut self,
        protocol_version: String,
        supplied_challenge_id: String,
        proof: String,
    ) -> Result<ServerMessage, ErrorCode> {
        if protocol_version != AGENT_IPC_PROTOCOL_VERSION {
            return Err(ErrorCode::UnsupportedContract);
        }
        let previous = std::mem::replace(&mut self.state, SessionState::Closed);
        let SessionState::Challenge {
            challenge_id,
            challenge,
            client_nonce,
            adapter_identity,
            adapter_version,
            issued_at,
        } = previous
        else {
            return Err(ErrorCode::ReplayDetected);
        };
        if issued_at.elapsed() >= self.challenge_ttl {
            return Err(ErrorCode::ChallengeExpired);
        }
        if supplied_challenge_id != challenge_id {
            return Err(ErrorCode::HandshakeFailed);
        }
        let binding = AuthenticationBinding {
            challenge_id: &challenge_id,
            challenge: &challenge,
            client_nonce: &client_nonce,
            adapter_id: adapter_identity.adapter_id(),
            adapter_version: &adapter_version,
        };
        self.agent
            .adapter_authentication
            .get(adapter_identity)
            .ok_or(ErrorCode::UnauthenticatedAdapter)?
            .expose(|secret| verify_authentication_proof(secret, &binding, &proof))
            .map_err(|_| ErrorCode::HandshakeFailed)?;

        let connection_id =
            random_authentication_value().map_err(|_| ErrorCode::HandshakeFailed)?;
        self.state = SessionState::Authenticated {
            connection_id: connection_id.clone(),
            next_sequence: 1,
            requests_consumed: 0,
        };
        Ok(ServerMessage::Authenticated {
            protocol_version: AGENT_IPC_PROTOCOL_VERSION.to_owned(),
            connection_id,
            max_frame_bytes: MAX_FRAME_BYTES,
            max_requests_per_connection: MAX_REQUESTS_PER_CONNECTION,
            next_sequence: 1,
        })
    }

    fn consume_authenticated_request(
        &mut self,
        protocol_version: String,
        supplied_connection_id: String,
        supplied_sequence: u64,
    ) -> Result<u64, ErrorCode> {
        if protocol_version != AGENT_IPC_PROTOCOL_VERSION {
            return Err(ErrorCode::UnsupportedContract);
        }
        let SessionState::Authenticated {
            connection_id,
            next_sequence,
            requests_consumed,
        } = &mut self.state
        else {
            return Err(ErrorCode::UnauthenticatedAdapter);
        };
        if supplied_connection_id != *connection_id || supplied_sequence != *next_sequence {
            return Err(ErrorCode::ReplayDetected);
        }
        if *requests_consumed >= MAX_REQUESTS_PER_CONNECTION {
            return Err(ErrorCode::SessionLimitReached);
        }
        *next_sequence = next_sequence
            .checked_add(1)
            .ok_or(ErrorCode::ReplayDetected)?;
        *requests_consumed += 1;
        Ok(*next_sequence)
    }
}

#[cfg(all(test, not(target_os = "windows")))]
mod tests {
    use std::{
        fs,
        io::Cursor,
        path::PathBuf,
        process,
        sync::atomic::{AtomicU64, Ordering},
    };

    use base64::{Engine as _, engine::general_purpose::URL_SAFE_NO_PAD};
    use measurably_contracts::{CoreRecordedAt, UnrecordedPromptEvaluatedV1};
    use measurably_ipc::{AUTH_VALUE_BYTES, create_authentication_proof};
    use measurably_keystore::{KeyMaterial, MemoryKeyStore};

    use super::*;

    static NEXT_DIRECTORY: AtomicU64 = AtomicU64::new(0);
    const CONTENT_CANARY: &str = "private.prompt.canary.must-not-appear";

    struct TestDirectory(PathBuf);

    impl TestDirectory {
        fn new() -> Self {
            let base = std::env::temp_dir();
            #[cfg(any(target_os = "macos", target_os = "linux"))]
            let base = base.canonicalize().unwrap();
            let path = base.join(format!(
                "msr-a-{}-{}",
                process::id(),
                NEXT_DIRECTORY.fetch_add(1, Ordering::Relaxed)
            ));
            fs::create_dir(&path).unwrap();
            #[cfg(any(target_os = "macos", target_os = "linux"))]
            {
                use std::os::unix::fs::PermissionsExt;

                fs::set_permissions(&path, fs::Permissions::from_mode(0o700)).unwrap();
            }
            Self(path)
        }

        fn database(&self) -> PathBuf {
            self.0.join("events.db")
        }
    }

    impl Drop for TestDirectory {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn provision(purpose: SecretPurpose, key_store: &MemoryKeyStore) {
        key_store
            .store(purpose, &KeyMaterial::generate().unwrap())
            .unwrap();
    }

    fn provision_agent_with_known_adapter_secret(
        directory: &TestDirectory,
    ) -> (PersistentAgent, [u8; AUTH_VALUE_BYTES]) {
        let key_store = MemoryKeyStore::default();
        provision(SecretPurpose::SqlCipher, &key_store);
        provision(SecretPurpose::MeasurementIdentity, &key_store);
        let material = KeyMaterial::generate().unwrap();
        let mut secret = [0_u8; AUTH_VALUE_BYTES];
        material.expose(|bytes| secret.copy_from_slice(bytes));
        key_store
            .store(
                SecretPurpose::AdapterAuthentication(AdapterIdentity::CodexHook),
                &material,
            )
            .unwrap();
        (
            PersistentAgent::open(directory.database(), &key_store).unwrap(),
            secret,
        )
    }

    fn client_message(value: serde_json::Value) -> ClientMessage {
        serde_json::from_value(value).unwrap()
    }

    fn client_message_v2(value: serde_json::Value) -> ClientMessageV2 {
        serde_json::from_value(value).unwrap()
    }

    fn decode_v2_request(request: measurably_ipc::EncodedClientRequestV2) -> ClientMessageV2 {
        let mut frame = Vec::new();
        measurably_ipc::write_encoded_client_request_v2(&mut frame, request).unwrap();
        measurably_ipc::read_client_message_v2(&mut Cursor::new(frame))
            .unwrap()
            .unwrap()
    }

    fn provision_agent_for_role(
        directory: &TestDirectory,
        identity: AdapterIdentity,
    ) -> (PersistentAgent, [u8; AUTH_VALUE_BYTES]) {
        let key_store = MemoryKeyStore::default();
        provision(SecretPurpose::SqlCipher, &key_store);
        provision(SecretPurpose::MeasurementIdentity, &key_store);
        let material = KeyMaterial::generate().unwrap();
        let mut secret = [0_u8; AUTH_VALUE_BYTES];
        material.expose(|bytes| secret.copy_from_slice(bytes));
        key_store
            .store(SecretPurpose::AdapterAuthentication(identity), &material)
            .unwrap();
        (
            PersistentAgent::open(directory.database(), &key_store).unwrap(),
            secret,
        )
    }

    fn authenticate_v2<'a>(
        agent: &'a mut PersistentAgent,
        identity: AdapterIdentity,
        secret: &[u8; AUTH_VALUE_BYTES],
    ) -> (AgentSessionV2<'a>, measurably_ipc::AgentIpcV2Client, String) {
        const ADAPTER_VERSION: &str = measurably_ipc::SUPPORTED_ADAPTER_VERSION_V2;
        let adapter_id = identity.adapter_id();
        let mut session = AgentSessionV2::new(agent);
        let mut client =
            measurably_ipc::AgentIpcV2Client::new(adapter_id, ADAPTER_VERSION, *secret).unwrap();
        let challenge = session.handle(decode_v2_request(client.begin_handshake().unwrap()));
        let authentication = decode_v2_request(client.accept_challenge(challenge).unwrap());
        let authenticated = session.handle(authentication);
        let ServerMessageV2::Authenticated { connection_id, .. } = &authenticated else {
            panic!("expected v2 authentication")
        };
        let connection_id = connection_id.clone();
        client.accept_authenticated(authenticated).unwrap();
        (session, client, connection_id)
    }

    fn authenticate<'a>(
        agent: &'a mut PersistentAgent,
        secret: &[u8; AUTH_VALUE_BYTES],
    ) -> (AgentSession<'a>, String) {
        const ADAPTER_ID: &str = "dev.measurably.codex-hook";
        const ADAPTER_VERSION: &str = "1.0.0";
        let nonce = URL_SAFE_NO_PAD.encode([3_u8; AUTH_VALUE_BYTES]);
        let mut session = AgentSession::new(agent);
        let ServerMessage::Challenge {
            challenge_id,
            challenge,
            ..
        } = session.handle(client_message(serde_json::json!({
            "type":"hello",
            "protocol_version":AGENT_IPC_PROTOCOL_VERSION,
            "adapter_id":ADAPTER_ID,
            "adapter_version":ADAPTER_VERSION,
            "client_nonce":nonce
        })))
        else {
            panic!("expected challenge")
        };
        let proof = create_authentication_proof(
            secret,
            &AuthenticationBinding {
                challenge_id: &challenge_id,
                challenge: &challenge,
                client_nonce: &nonce,
                adapter_id: ADAPTER_ID,
                adapter_version: ADAPTER_VERSION,
            },
        )
        .unwrap();
        let ServerMessage::Authenticated { connection_id, .. } =
            session.handle(client_message(serde_json::json!({
                "type":"authenticate",
                "protocol_version":AGENT_IPC_PROTOCOL_VERSION,
                "challenge_id":challenge_id,
                "proof":proof
            })))
        else {
            panic!("expected authentication")
        };
        (session, connection_id)
    }

    fn event(id: &str, rule_id: &str) -> PromptEvaluatedEventV1 {
        let value = serde_json::json!({
            "schema_version":"1.0",
            "event_id":id,
            "event_type":"prompt_evaluated",
            "occurred_at":"2026-09-02T14:31:22.184Z",
            "session_ref":"AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
            "source":{
                "family":"codex",
                "surface":"cli",
                "adapter_id":"dev.measurably.codex-hook",
                "adapter_version":"1.0.0",
                "capture_method":"official_hook",
                "source_version_bucket":"0.136"
            },
            "context":{
                "task_profile":"build",
                "task_class":"implementation",
                "session_context":"current_prompt_only",
                "os_family":"linux",
                "architecture":"x86_64"
            },
            "payload":{
                "length_bucket":"257_512",
                "token_bucket":"65_128",
                "readiness":{
                    "overall":78,
                    "objective_clarity":86,
                    "context_sufficiency":74,
                    "constraints_authority":82,
                    "acceptance_verification":71,
                    "output_expectation":75,
                    "iteration_leverage":80,
                    "confidence":84
                },
                "engine_version":"2.0.0-alpha.1",
                "rubric_version":"build-1.0.0",
                "policy_version":"observe-1.0.0",
                "fired_rule_ids":[rule_id],
                "model":null
            }
        });
        UnrecordedPromptEvaluatedV1::parse_json(value.to_string().as_bytes())
            .unwrap()
            .record(CoreRecordedAt::from_utc_millis("2026-09-02T14:31:22.207Z").unwrap())
            .unwrap()
    }

    #[test]
    fn missing_keys_fail_closed_without_creating_a_database() {
        let directory = TestDirectory::new();
        let path = directory.database();
        let key_store = MemoryKeyStore::default();

        assert!(matches!(
            PersistentAgent::open(&path, &key_store),
            Err(PersistentAgentError::SqlCipherKeyMissing)
        ));
        assert!(!path.exists());

        provision(SecretPurpose::SqlCipher, &key_store);
        assert!(matches!(
            PersistentAgent::open(&path, &key_store),
            Err(PersistentAgentError::AdapterAuthenticationKeysMissing)
        ));
        assert!(!path.exists());
        assert!(
            key_store
                .load(SecretPurpose::AdapterAuthentication(
                    AdapterIdentity::CodexHook,
                ))
                .unwrap()
                .is_none()
        );
    }

    #[cfg(any(target_os = "macos", target_os = "linux"))]
    #[test]
    fn unsafe_database_path_is_rejected_before_service_endpoint_creation() {
        use std::os::unix::fs::PermissionsExt;

        let runtime = TestDirectory::new();
        let database_parent = TestDirectory::new();
        fs::set_permissions(&database_parent.0, fs::Permissions::from_mode(0o770)).unwrap();
        let key_store = MemoryKeyStore::default();

        assert!(matches!(
            PersistentAgentService::open_in(&runtime.0, database_parent.database(), &key_store),
            Err(PersistentAgentServiceOpenError::DatabasePath)
        ));
        assert_eq!(fs::read_dir(&runtime.0).unwrap().count(), 0);
    }

    #[test]
    fn encrypted_persistence_reopens_and_health_is_content_free() {
        let directory = TestDirectory::new();
        let path = directory.database();
        let key_store = MemoryKeyStore::default();
        provision(SecretPurpose::SqlCipher, &key_store);
        provision(SecretPurpose::MeasurementIdentity, &key_store);
        provision(
            SecretPurpose::AdapterAuthentication(AdapterIdentity::CodexHook),
            &key_store,
        );

        {
            let mut agent = PersistentAgent::open(&path, &key_store).unwrap();
            assert_eq!(
                agent
                    .append(&event(
                        "018f47ec-7d2a-4bf8-a7f0-f2b45c7c9101",
                        CONTENT_CANARY
                    ))
                    .unwrap(),
                AppendOutcome::Inserted
            );
            let health = format!("{:?}", agent.health().unwrap());
            assert!(!health.contains(CONTENT_CANARY));
        }

        let agent = PersistentAgent::open(&path, &key_store).unwrap();
        let history = agent.history(10).unwrap();
        assert_eq!(history.len(), 1);
        assert_eq!(
            history[0].event_id(),
            "018f47ec-7d2a-4bf8-a7f0-f2b45c7c9101"
        );

        for candidate in [
            path.clone(),
            PathBuf::from(format!("{}-wal", path.display())),
            PathBuf::from(format!("{}-shm", path.display())),
        ] {
            if candidate.exists() {
                let bytes = fs::read(candidate).unwrap();
                assert!(
                    !bytes
                        .windows(CONTENT_CANARY.len())
                        .any(|window| { window == CONTENT_CANARY.as_bytes() })
                );
            }
        }
    }

    #[test]
    fn append_is_idempotent_and_history_is_bounded() {
        let directory = TestDirectory::new();
        let key_store = MemoryKeyStore::default();
        provision(SecretPurpose::SqlCipher, &key_store);
        provision(SecretPurpose::MeasurementIdentity, &key_store);
        provision(
            SecretPurpose::AdapterAuthentication(AdapterIdentity::CodexHook),
            &key_store,
        );
        let mut agent = PersistentAgent::open(directory.database(), &key_store).unwrap();
        let existing_event = event(
            "a40abf21-b665-46a3-aa62-168243f4f3c2",
            "build.acceptance.explicit",
        );

        assert_eq!(
            agent.append(&existing_event).unwrap(),
            AppendOutcome::Inserted
        );
        assert_eq!(
            agent.append(&existing_event).unwrap(),
            AppendOutcome::DuplicateAccepted
        );
        let conflicting = event(
            "a40abf21-b665-46a3-aa62-168243f4f3c2",
            "build.authority.bounded",
        );
        assert_eq!(
            agent.append(&conflicting),
            Ok(AppendOutcome::IdempotencyConflict)
        );
        assert!(agent.history(0).unwrap().is_empty());
        for index in 0..101_u64 {
            let id = format!("00000000-0000-4000-8000-{index:012x}");
            agent
                .append(&event(&id, "build.acceptance.explicit"))
                .unwrap();
        }
        assert_eq!(agent.history(1_000).unwrap().len(), 100);
    }

    #[test]
    fn v2_desktop_evaluates_retries_and_reads_content_free_history() {
        let directory = TestDirectory::new();
        let (mut agent, secret) = provision_agent_for_role(&directory, AdapterIdentity::Desktop);
        let (mut session, mut client, _connection_id) =
            authenticate_v2(&mut agent, AdapterIdentity::Desktop, &secret);
        let event_id = "7a5f9350-e160-4d83-95ca-63b7169e8e57";
        let prompt = "private.prompt.canary build a parser and verify tests";
        let request = |client: &mut measurably_ipc::AgentIpcV2Client| {
            let input = measurably_ipc::TransientPromptInput::new(
                event_id,
                1_700_000_000_000_u64,
                measurably_contracts::SourceFamily::Measurably,
                measurably_contracts::SourceSurface::Desktop,
                "dev.measurably.desktop",
                measurably_ipc::SUPPORTED_ADAPTER_VERSION_V2,
                measurably_contracts::CaptureMethod::ExplicitEditor,
                Some("private-session-canary".to_owned()),
                prompt,
            )
            .unwrap();
            decode_v2_request(client.evaluate_request(input).unwrap())
        };

        let first = session.handle(request(&mut client));
        let encoded = serde_json::to_string(&first).unwrap();
        assert!(!encoded.contains("private.prompt.canary"));
        assert!(!encoded.contains("private-session-canary"));
        client.accept_evaluation(first.clone()).unwrap();
        let ServerMessageV2::Evaluated {
            result,
            next_sequence: 2,
            ..
        } = first
        else {
            panic!("expected evaluated response")
        };
        assert_eq!(result.event().event_id(), event_id);
        assert_eq!(result.event().overall(), Some(result.coaching().overall));
        let first_event = result.event().clone();
        let first_coaching = result.coaching().clone();
        let duplicate_response = session.handle(request(&mut client));
        client
            .accept_evaluation(duplicate_response.clone())
            .unwrap();
        let ServerMessageV2::DuplicateAccepted {
            result: duplicate,
            next_sequence: 3,
            ..
        } = duplicate_response
        else {
            panic!("expected duplicate evaluation receipt")
        };
        assert_eq!(duplicate.event(), &first_event);
        assert_eq!(duplicate.coaching(), &first_coaching);
        let history = session.handle(decode_v2_request(client.history_request(10).unwrap()));
        let history_json = serde_json::to_string(&history).unwrap();
        assert!(!history_json.contains("private.prompt.canary"));
        assert!(!history_json.contains("private-session-canary"));
        let ServerMessageV2::History {
            page,
            next_sequence: 4,
            ..
        } = history
        else {
            panic!("expected history")
        };
        assert_eq!(page.events().len(), 1);
        assert_eq!(page.events()[0].event_id(), event_id);
    }

    #[test]
    fn v2_replayed_sealed_evaluate_is_rejected_before_a_second_open() {
        let directory = TestDirectory::new();
        let (mut agent, secret) = provision_agent_for_role(&directory, AdapterIdentity::Desktop);
        let (mut session, mut client, _connection_id) =
            authenticate_v2(&mut agent, AdapterIdentity::Desktop, &secret);
        let input = measurably_ipc::TransientPromptInput::new(
            "8476ec73-6980-4dfa-8619-e566c1b47459",
            1_700_000_000_000,
            measurably_contracts::SourceFamily::Measurably,
            measurably_contracts::SourceSurface::Desktop,
            "dev.measurably.desktop",
            measurably_ipc::SUPPORTED_ADAPTER_VERSION_V2,
            measurably_contracts::CaptureMethod::ExplicitEditor,
            Some("private-replay-session".to_owned()),
            "private replay prompt",
        )
        .unwrap();
        let request = client.evaluate_request(input).unwrap();
        let mut frame = Vec::new();
        measurably_ipc::write_encoded_client_request_v2(&mut frame, request).unwrap();
        assert!(!String::from_utf8_lossy(&frame).contains("private replay prompt"));
        assert!(!String::from_utf8_lossy(&frame).contains("private-replay-session"));

        let first = measurably_ipc::read_client_message_v2(&mut Cursor::new(frame.clone()))
            .unwrap()
            .unwrap();
        assert!(matches!(
            session.handle(first),
            ServerMessageV2::Evaluated { .. }
        ));
        let replay = measurably_ipc::read_client_message_v2(&mut Cursor::new(frame))
            .unwrap()
            .unwrap();
        assert!(matches!(
            session.handle(replay),
            ServerMessageV2::AuthenticatedError {
                code: ErrorCodeV2::ReplayDetected,
                ..
            }
        ));
    }

    #[test]
    fn v2_hook_role_is_denied_history_server_side() {
        let directory = TestDirectory::new();
        let (mut agent, secret) = provision_agent_for_role(&directory, AdapterIdentity::CodexHook);
        let (mut session, _client, connection_id) =
            authenticate_v2(&mut agent, AdapterIdentity::CodexHook, &secret);

        let response = session.handle(client_message_v2(serde_json::json!({
            "type":"history",
            "protocol_version":AGENT_IPC_PROTOCOL_VERSION_V2,
            "connection_id":connection_id,
            "sequence":1,
            "limit":1,
            "authentication":URL_SAFE_NO_PAD.encode([0_u8; AUTH_VALUE_BYTES])
        })));
        assert!(matches!(
            response,
            ServerMessageV2::AuthenticatedError {
                code: ErrorCodeV2::CapabilityDenied,
                ..
            }
        ));
    }

    #[test]
    fn v2_hook_roles_persist_exact_canonical_aes_without_private_content() {
        for (index, identity, family) in [
            (
                0_u8,
                AdapterIdentity::CodexHook,
                measurably_contracts::SourceFamily::Codex,
            ),
            (
                1_u8,
                AdapterIdentity::ClaudeHook,
                measurably_contracts::SourceFamily::Claude,
            ),
        ] {
            let directory = TestDirectory::new();
            let (mut agent, secret) = provision_agent_for_role(&directory, identity);
            let (mut session, mut client, _connection_id) =
                authenticate_v2(&mut agent, identity, &secret);
            let event_id = format!("e9f0f4b1-8cb1-42b7-a5f9-72e043b3126{index}");
            let prompt = "private.hook.canary Build a JSON parser. Return Rust code and tests.";
            let expected = measurably_core::CanonicalAesScorerV1.score(prompt).unwrap();
            let request = |client: &mut measurably_ipc::AgentIpcV2Client, occurred_at_ms| {
                let input = measurably_ipc::TransientPromptInput::new(
                    &event_id,
                    occurred_at_ms,
                    family.clone(),
                    measurably_contracts::SourceSurface::Cli,
                    identity.adapter_id(),
                    measurably_ipc::SUPPORTED_ADAPTER_VERSION_V2,
                    measurably_contracts::CaptureMethod::OfficialHook,
                    Some("private-hook-session-canary".to_owned()),
                    prompt,
                )
                .unwrap();
                decode_v2_request(client.evaluate_request(input).unwrap())
            };

            let first = session.handle(request(&mut client, 1_700_000_000_000));
            let encoded = serde_json::to_string(&first).unwrap();
            assert!(!encoded.contains("private.hook.canary"));
            assert!(!encoded.contains("private-hook-session-canary"));
            client.accept_evaluation(first.clone()).unwrap();
            let ServerMessageV2::Evaluated { result, .. } = first else {
                panic!("expected canonical hook evaluation")
            };
            assert_eq!(
                result.event().schema_version(),
                measurably_contracts::EventSchemaVersionV1::V1_1
            );
            assert!(result.event().readiness().is_none());
            let actual = result.event().canonical_aes().unwrap();
            assert_eq!(actual.overall, expected.overall);
            assert_eq!(actual.specificity, expected.dimensions.specificity);
            assert_eq!(
                actual.context_engineering,
                expected.dimensions.context_engineering
            );
            assert_eq!(
                actual.task_decomposition,
                expected.dimensions.task_decomposition
            );
            assert_eq!(
                actual.iteration_quality,
                expected.dimensions.iteration_quality
            );
            assert_eq!(
                actual.token_efficiency,
                expected.dimensions.token_efficiency
            );
            assert_eq!(
                actual.output_specification,
                expected.dimensions.output_specification
            );
            assert_eq!(
                actual.recommendation_template_id,
                expected.recommendation_template_id
            );
            let occurred_at = result.event().occurred_at().to_owned();
            let recorded_at = result.event().recorded_at().to_owned();

            // Official hooks do not provide a replay-stable clock. A lost
            // response retry retains the first durable timestamps.
            let duplicate = session.handle(request(&mut client, 1_700_000_000_999));
            client.accept_evaluation(duplicate.clone()).unwrap();
            let ServerMessageV2::DuplicateAccepted { result, .. } = duplicate else {
                panic!("expected stable duplicate receipt")
            };
            assert_eq!(result.event().occurred_at(), occurred_at);
            assert_eq!(result.event().recorded_at(), recorded_at);
            assert_eq!(result.coaching().overall, expected.overall);
            assert_eq!(
                result.coaching().recommendation_template_ids,
                [expected.recommendation_template_id]
            );
            drop(session);
            assert_eq!(agent.history(10).unwrap().len(), 1);
        }
    }

    #[test]
    fn authenticated_health_consumes_sequence_and_replay_closes_session() {
        let directory = TestDirectory::new();
        let (mut agent, secret) = provision_agent_with_known_adapter_secret(&directory);
        let (mut session, connection_id) = authenticate(&mut agent, &secret);
        assert_eq!(
            session.handle(client_message(serde_json::json!({
                "type":"health",
                "protocol_version":AGENT_IPC_PROTOCOL_VERSION,
                "connection_id":connection_id,
                "sequence":1
            }))),
            ServerMessage::Health {
                encrypted_store: ComponentStatus::Ready,
                adapter_authentication: ComponentStatus::Ready,
                next_sequence: 2
            }
        );
        assert_eq!(
            session.handle(client_message(serde_json::json!({
                "type":"health",
                "protocol_version":AGENT_IPC_PROTOCOL_VERSION,
                "connection_id":connection_id,
                "sequence":1
            }))),
            ServerMessage::Error {
                code: ErrorCode::ReplayDetected
            }
        );
    }

    #[test]
    fn authenticated_session_has_a_hard_request_cap() {
        let directory = TestDirectory::new();
        let (mut agent, secret) = provision_agent_with_known_adapter_secret(&directory);
        let (mut session, connection_id) = authenticate(&mut agent, &secret);
        for sequence in 1..=u64::from(MAX_REQUESTS_PER_CONNECTION) {
            assert!(matches!(
                session.handle(client_message(serde_json::json!({
                    "type":"health",
                    "protocol_version":AGENT_IPC_PROTOCOL_VERSION,
                    "connection_id":connection_id,
                    "sequence":sequence
                }))),
                ServerMessage::Health { .. }
            ));
        }
        assert_eq!(
            session.handle(client_message(serde_json::json!({
                "type":"health",
                "protocol_version":AGENT_IPC_PROTOCOL_VERSION,
                "connection_id":connection_id,
                "sequence":u64::from(MAX_REQUESTS_PER_CONNECTION) + 1
            }))),
            ServerMessage::Error {
                code: ErrorCode::SessionLimitReached
            }
        );
    }

    #[test]
    fn rejects_wrong_proof_and_consumes_challenge() {
        let directory = TestDirectory::new();
        let (mut agent, _) = provision_agent_with_known_adapter_secret(&directory);
        let nonce = URL_SAFE_NO_PAD.encode([3_u8; AUTH_VALUE_BYTES]);
        let mut session = AgentSession::new(&mut agent);
        let ServerMessage::Challenge { challenge_id, .. } =
            session.handle(client_message(serde_json::json!({
                "type":"hello","protocol_version":AGENT_IPC_PROTOCOL_VERSION,
                "adapter_id":"dev.measurably.codex-hook","adapter_version":"1.0.0",
                "client_nonce":nonce
            })))
        else {
            panic!("expected challenge")
        };
        assert_eq!(
            session.handle(client_message(serde_json::json!({
                "type":"authenticate","protocol_version":AGENT_IPC_PROTOCOL_VERSION,
                "challenge_id":challenge_id,"proof":URL_SAFE_NO_PAD.encode([0_u8; 32])
            }))),
            ServerMessage::Error {
                code: ErrorCode::HandshakeFailed
            }
        );
        assert_eq!(
            session.handle(client_message(serde_json::json!({
                "type":"authenticate","protocol_version":AGENT_IPC_PROTOCOL_VERSION,
                "challenge_id":challenge_id,"proof":URL_SAFE_NO_PAD.encode([0_u8; 32])
            }))),
            ServerMessage::Error {
                code: ErrorCode::ReplayDetected
            }
        );
    }

    #[test]
    fn hello_requires_an_allowlisted_and_provisioned_adapter_before_challenge() {
        let directory = TestDirectory::new();
        let key_store = MemoryKeyStore::default();
        provision(SecretPurpose::SqlCipher, &key_store);
        provision(SecretPurpose::MeasurementIdentity, &key_store);
        provision(
            SecretPurpose::AdapterAuthentication(AdapterIdentity::CodexHook),
            &key_store,
        );
        let mut agent = PersistentAgent::open(directory.database(), &key_store).unwrap();
        let nonce = URL_SAFE_NO_PAD.encode([3_u8; AUTH_VALUE_BYTES]);

        let mut unknown_session = AgentSession::new(&mut agent);
        assert_eq!(
            unknown_session.handle(ClientMessage::Hello {
                protocol_version: AGENT_IPC_PROTOCOL_VERSION.to_owned(),
                adapter_id: "dev.measurably.unknown-hook".to_owned(),
                adapter_version: "1.0.0".to_owned(),
                client_nonce: nonce.clone(),
            }),
            ServerMessage::Error {
                code: ErrorCode::UnauthenticatedAdapter
            }
        );

        let mut unprovisioned_session = AgentSession::new(&mut agent);
        assert_eq!(
            unprovisioned_session.handle(ClientMessage::Hello {
                protocol_version: AGENT_IPC_PROTOCOL_VERSION.to_owned(),
                adapter_id: AdapterIdentity::BrowserHost.adapter_id().to_owned(),
                adapter_version: "1.0.0".to_owned(),
                client_nonce: nonce,
            }),
            ServerMessage::Error {
                code: ErrorCode::UnauthenticatedAdapter
            }
        );
    }

    #[test]
    fn one_adapters_key_cannot_impersonate_another_adapter() {
        let directory = TestDirectory::new();
        let key_store = MemoryKeyStore::default();
        provision(SecretPurpose::SqlCipher, &key_store);
        provision(SecretPurpose::MeasurementIdentity, &key_store);

        let codex_material = KeyMaterial::generate().unwrap();
        let browser_material = KeyMaterial::generate().unwrap();
        let mut browser_secret = [0_u8; AUTH_VALUE_BYTES];
        browser_material.expose(|bytes| browser_secret.copy_from_slice(bytes));
        key_store
            .store(
                SecretPurpose::AdapterAuthentication(AdapterIdentity::CodexHook),
                &codex_material,
            )
            .unwrap();
        key_store
            .store(
                SecretPurpose::AdapterAuthentication(AdapterIdentity::BrowserHost),
                &browser_material,
            )
            .unwrap();

        let mut agent = PersistentAgent::open(directory.database(), &key_store).unwrap();
        let mut session = AgentSession::new(&mut agent);
        let nonce = URL_SAFE_NO_PAD.encode([3_u8; AUTH_VALUE_BYTES]);
        let ServerMessage::Challenge {
            challenge_id,
            challenge,
            ..
        } = session.handle(ClientMessage::Hello {
            protocol_version: AGENT_IPC_PROTOCOL_VERSION.to_owned(),
            adapter_id: AdapterIdentity::CodexHook.adapter_id().to_owned(),
            adapter_version: "1.0.0".to_owned(),
            client_nonce: nonce.clone(),
        })
        else {
            panic!("expected challenge")
        };
        let browser_proof = create_authentication_proof(
            &browser_secret,
            &AuthenticationBinding {
                challenge_id: &challenge_id,
                challenge: &challenge,
                client_nonce: &nonce,
                adapter_id: AdapterIdentity::CodexHook.adapter_id(),
                adapter_version: "1.0.0",
            },
        )
        .unwrap();

        assert_eq!(
            session.handle(ClientMessage::Authenticate {
                protocol_version: AGENT_IPC_PROTOCOL_VERSION.to_owned(),
                challenge_id,
                proof: browser_proof,
            }),
            ServerMessage::Error {
                code: ErrorCode::HandshakeFailed
            }
        );
    }

    #[test]
    fn unknown_submit_command_is_rejected_before_session_handling() {
        assert!(
            serde_json::from_value::<ClientMessage>(serde_json::json!({
                "type":"submit_event",
                "protocol_version":AGENT_IPC_PROTOCOL_VERSION,
                "connection_id":"AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
                "sequence":1,
                "event":{
                    "payload":{"readiness":{"overall":100}}
                }
            }))
            .is_err()
        );
    }

    #[test]
    fn expired_challenge_is_single_use() {
        let directory = TestDirectory::new();
        let (mut agent, _) = provision_agent_with_known_adapter_secret(&directory);
        let nonce = URL_SAFE_NO_PAD.encode([3_u8; AUTH_VALUE_BYTES]);
        let mut session = AgentSession::new(&mut agent).with_challenge_ttl(Duration::ZERO);
        let ServerMessage::Challenge { challenge_id, .. } =
            session.handle(client_message(serde_json::json!({
                "type":"hello","protocol_version":AGENT_IPC_PROTOCOL_VERSION,
                "adapter_id":"dev.measurably.codex-hook","adapter_version":"1.0.0",
                "client_nonce":nonce
            })))
        else {
            panic!("expected challenge")
        };
        assert_eq!(
            session.handle(client_message(serde_json::json!({
                "type":"authenticate","protocol_version":AGENT_IPC_PROTOCOL_VERSION,
                "challenge_id":challenge_id,"proof":URL_SAFE_NO_PAD.encode([0_u8; 32])
            }))),
            ServerMessage::Error {
                code: ErrorCode::ChallengeExpired
            }
        );
    }

    /*
     * Intentionally no service submit test: authenticated IPC must not accept
     * adapter-authored scores. The future ingest path must receive bounded
     * transient input and run canonical core scoring before persistence.
     */

    #[cfg(any(target_os = "macos", target_os = "linux"))]
    #[test]
    fn service_lease_is_acquired_before_a_second_writer_can_open() {
        use std::os::unix::fs::PermissionsExt;

        let directory = TestDirectory::new();
        fs::set_permissions(&directory.0, fs::Permissions::from_mode(0o700)).unwrap();
        let key_store = MemoryKeyStore::default();
        provision(SecretPurpose::SqlCipher, &key_store);
        provision(SecretPurpose::MeasurementIdentity, &key_store);
        provision(
            SecretPurpose::AdapterAuthentication(AdapterIdentity::CodexHook),
            &key_store,
        );

        let mut service =
            PersistentAgentService::open_in(&directory.0, directory.database(), &key_store)
                .unwrap();
        assert!(service.socket_path().exists());
        service.set_nonblocking(true).unwrap();
        assert!(!service.try_serve_next().unwrap());
        service.set_nonblocking(false).unwrap();
        assert!(matches!(
            PersistentAgentService::open_in(&directory.0, directory.database(), &key_store),
            Err(PersistentAgentServiceOpenError::Endpoint(
                measurably_platform::local_ipc::LocalIpcError::AlreadyRunning
            ))
        ));
        let socket_path = service.socket_path().to_owned();
        drop(service);
        assert!(!socket_path.exists());
    }

    #[cfg(any(target_os = "macos", target_os = "linux"))]
    #[test]
    fn nonblocking_listener_restores_accepted_peer_before_authenticated_wire_session() {
        use std::{net::Shutdown, os::unix::net::UnixStream, sync::mpsc, thread, time::Duration};

        use measurably_ipc::{
            AgentIpcV2Client, read_server_message_v2, write_encoded_client_request_v2,
        };

        let directory = TestDirectory::new();
        fs::set_permissions(
            &directory.0,
            <fs::Permissions as std::os::unix::fs::PermissionsExt>::from_mode(0o700),
        )
        .unwrap();
        let key_store = MemoryKeyStore::default();
        provision(SecretPurpose::SqlCipher, &key_store);
        provision(SecretPurpose::MeasurementIdentity, &key_store);
        let material = KeyMaterial::generate().unwrap();
        let mut secret = [0_u8; AUTH_VALUE_BYTES];
        material.expose(|bytes| secret.copy_from_slice(bytes));
        key_store
            .store(
                SecretPurpose::AdapterAuthentication(AdapterIdentity::CodexHook),
                &material,
            )
            .unwrap();
        let mut service =
            PersistentAgentService::open_in(&directory.0, directory.database(), &key_store)
                .unwrap();
        service.set_nonblocking(true).unwrap();
        let socket_path = service.socket_path().to_owned();
        let (connected_sender, connected_receiver) = mpsc::channel();

        let client = thread::spawn(move || {
            let mut stream = UnixStream::connect(socket_path).unwrap();
            connected_sender.send(()).unwrap();
            // Ensure the server accepts before a complete Hello exists. On
            // macOS this deterministically exposed inherited O_NONBLOCK as an
            // InvalidFrame response before accepted peers were normalized.
            thread::sleep(Duration::from_millis(25));
            let mut protocol = AgentIpcV2Client::new(
                "dev.measurably.codex-hook",
                measurably_ipc::SUPPORTED_ADAPTER_VERSION_V2,
                secret,
            )
            .unwrap();
            write_encoded_client_request_v2(&mut stream, protocol.begin_handshake().unwrap())
                .unwrap();
            let challenge = read_server_message_v2(&mut stream).unwrap().unwrap();
            let authentication = protocol.accept_challenge(challenge).unwrap();
            write_encoded_client_request_v2(&mut stream, authentication).unwrap();
            let authenticated = read_server_message_v2(&mut stream).unwrap().unwrap();
            protocol.accept_authenticated(authenticated).unwrap();
            write_encoded_client_request_v2(&mut stream, protocol.health_request().unwrap())
                .unwrap();
            let response = read_server_message_v2(&mut stream).unwrap().unwrap();
            protocol.accept_health(response).unwrap();
            stream.shutdown(Shutdown::Write).unwrap();
            protocol.phase()
        });

        connected_receiver.recv().unwrap();
        assert!(service.try_serve_next().unwrap());
        assert_eq!(
            client.join().unwrap(),
            measurably_ipc::AgentIpcV2ClientPhase::Authenticated
        );
    }
}

#[cfg(all(test, target_os = "windows"))]
mod windows_tests {
    use measurably_keystore::{KeyMaterial, MemoryKeyStore};

    use super::*;

    #[test]
    fn service_credentials_fail_closed_and_are_independently_required() {
        let store = MemoryKeyStore::default();
        assert!(matches!(
            windows_service_credentials(&store),
            Err(PersistentAgentServiceOpenError::EndpointCapabilityMissing)
        ));

        store
            .store(
                SecretPurpose::IpcEndpointCapability,
                &KeyMaterial::generate().unwrap(),
            )
            .unwrap();
        assert!(matches!(
            windows_service_credentials(&store),
            Err(PersistentAgentServiceOpenError::ServiceLeaseMissing)
        ));

        store
            .store(
                SecretPurpose::IpcServiceLease,
                &KeyMaterial::generate().unwrap(),
            )
            .unwrap();
        assert!(windows_service_credentials(&store).is_ok());
    }
}
