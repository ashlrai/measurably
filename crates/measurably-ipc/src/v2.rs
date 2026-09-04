//! Authenticated `agent-ipc.2` protocol.
//!
//! V2 is deliberately separate from the health-only v1 enums so an older peer
//! cannot silently interpret a capability-bearing session. Prompt text and the
//! source session reference exist only in [`TransientPromptInput`]. That type is
//! neither `Debug`, `Clone`, nor `Serialize`; outbound encoding is available
//! only through [`AgentIpcV2Client::evaluate_request`], and decoded values are
//! exposed to the server through a scoped borrow. Both the decoded value and
//! encoded request buffer zeroize their sensitive bytes on every drop path.

use std::io::{Read, Write};

use base64::{Engine as _, engine::general_purpose::URL_SAFE_NO_PAD};
use chacha20poly1305::{
    ChaCha20Poly1305, Nonce, Tag,
    aead::{AeadInPlace, KeyInit},
};
use hkdf::Hkdf;
use hmac::{Hmac, Mac};
use measurably_contracts::{
    CaptureMethod, CoachingResultV1, PromptEvaluatedEventV1, PromptInput, SourceContext,
    SourceFamily, SourceSurface, TRANSIENT_PROTOCOL_VERSION,
};
use serde::{Deserialize, Deserializer, Serialize};
use sha2::{Digest, Sha256};
use zeroize::{Zeroize, Zeroizing};

use crate::{
    AUTH_VALUE_BYTES, AuthenticationBinding, CHALLENGE_TTL_MS, ComponentStatus, IpcError,
    MAX_AUTH_VALUE_BYTES, MAX_FRAME_BYTES, MAX_REQUESTS_PER_CONNECTION, read_frame,
    validate_authentication_value, write_frame,
};

type HmacSha256 = Hmac<Sha256>;

pub const AGENT_IPC_PROTOCOL_VERSION_V2: &str = "agent-ipc.2";
pub const SUPPORTED_ADAPTER_VERSION_V2: &str = env!("CARGO_PKG_VERSION");
pub const MAX_HISTORY_ITEMS: u16 = 50;
pub const MAX_HISTORY_PAGE_BYTES: usize = 48 * 1024;
pub const MAX_EVALUATION_RESULT_BYTES: usize = 48 * 1024;

const CLIENT_AUTH_DOMAIN_V2: &[u8] = b"measurably.agent-ipc.2.client";
const SERVER_AUTH_DOMAIN_V2: &[u8] = b"measurably.agent-ipc.2.server";
const SESSION_TRANSCRIPT_DOMAIN_V2: &[u8] = b"measurably.agent-ipc.2.session-transcript";
const CLIENT_TO_SERVER_KEY_DOMAIN_V2: &[u8] = b"measurably.agent-ipc.2.c2s-key";
const SERVER_TO_CLIENT_KEY_DOMAIN_V2: &[u8] = b"measurably.agent-ipc.2.s2c-key";
const SERVER_FINISHED_DOMAIN_V2: &[u8] = b"measurably.agent-ipc.2.server-finished";
const RECORD_AUTH_DOMAIN_V2: &[u8] = b"measurably.agent-ipc.2.record-auth";
const CLIENT_TO_SERVER_DIRECTION_V2: &[u8] = b"client_to_server";
const SERVER_TO_CLIENT_DIRECTION_V2: &[u8] = b"server_to_client";
const EVALUATE_AAD_DOMAIN_V2: &[u8] = b"measurably.agent-ipc.2.evaluate-aad";
const AEAD_NONCE_BYTES: usize = 12;
const AEAD_TAG_BYTES: usize = 16;

const BROWSER_HOST_ID: &str = "dev.measurably.browser-host";
const CLAUDE_HOOK_ID: &str = "dev.measurably.claude-hook";
const CLI_ID: &str = "dev.measurably.cli";
const CODEX_HOOK_ID: &str = "dev.measurably.codex-hook";
const DESKTOP_ID: &str = "dev.measurably.desktop";

#[derive(Debug, Clone, Copy, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum AdapterRole {
    BrowserHost,
    ClaudeHook,
    Cli,
    CodexHook,
    Desktop,
}

impl AdapterRole {
    pub fn from_adapter_id(adapter_id: &str) -> Result<Self, IpcError> {
        match adapter_id {
            BROWSER_HOST_ID => Ok(Self::BrowserHost),
            CLAUDE_HOOK_ID => Ok(Self::ClaudeHook),
            CLI_ID => Ok(Self::Cli),
            CODEX_HOOK_ID => Ok(Self::CodexHook),
            DESKTOP_ID => Ok(Self::Desktop),
            _ => Err(IpcError::InvalidAdapterIdentity),
        }
    }

    pub const fn adapter_id(self) -> &'static str {
        match self {
            Self::BrowserHost => BROWSER_HOST_ID,
            Self::ClaudeHook => CLAUDE_HOOK_ID,
            Self::Cli => CLI_ID,
            Self::CodexHook => CODEX_HOOK_ID,
            Self::Desktop => DESKTOP_ID,
        }
    }

    pub const fn supported_version(self) -> &'static str {
        SUPPORTED_ADAPTER_VERSION_V2
    }

    pub const fn capabilities(self) -> &'static [AgentCapability] {
        match self {
            Self::BrowserHost | Self::ClaudeHook | Self::Cli | Self::CodexHook => {
                &[AgentCapability::Health, AgentCapability::Evaluate]
            }
            Self::Desktop => &[
                AgentCapability::Health,
                AgentCapability::Evaluate,
                AgentCapability::History,
            ],
        }
    }

    pub fn permits(self, capability: AgentCapability) -> bool {
        self.capabilities().contains(&capability)
    }
}

#[derive(Debug, Clone, Copy, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum AgentCapability {
    Health,
    Evaluate,
    History,
}

/// A transient prompt plus source-session reference.
///
/// The fields are intentionally private. The type has no `Debug`, `Clone`, or
/// `Serialize` implementation. Server integrations should use [`Self::with_contract`]
/// and must not retain the borrowed content beyond that call.
///
/// ```compile_fail
/// fn requires_general_serialization<T: serde::Serialize>() {}
/// requires_general_serialization::<measurably_ipc::TransientPromptInput>();
/// ```
///
/// ```compile_fail
/// fn requires_debug_and_clone<T: std::fmt::Debug + Clone>() {}
/// requires_debug_and_clone::<measurably_ipc::TransientPromptInput>();
/// ```
pub struct TransientPromptInput {
    inner: PromptInput,
}

impl TransientPromptInput {
    #[allow(clippy::too_many_arguments)]
    pub fn new(
        event_id: impl Into<String>,
        occurred_at_ms: u64,
        family: SourceFamily,
        surface: SourceSurface,
        adapter_id: impl Into<String>,
        adapter_version: impl Into<String>,
        capture_method: CaptureMethod,
        session_ref: Option<String>,
        prompt: impl Into<String>,
    ) -> Result<Self, IpcError> {
        let mut input = PromptInput {
            protocol_version: TRANSIENT_PROTOCOL_VERSION.to_owned(),
            event_id: event_id.into(),
            occurred_at_ms,
            source: SourceContext {
                family,
                surface,
                adapter_id: adapter_id.into(),
                adapter_version: adapter_version.into(),
                capture_method,
            },
            session_ref,
            prompt: prompt.into(),
        };
        if input.validate().is_err() {
            zeroize_prompt_input(&mut input);
            return Err(IpcError::InvalidFrame);
        }
        Ok(Self { inner: input })
    }

    pub fn event_id(&self) -> &str {
        &self.inner.event_id
    }

    pub fn validate_for_adapter(
        &self,
        adapter_id: &str,
        adapter_version: &str,
    ) -> Result<(), IpcError> {
        validate_prompt_input_for_adapter(&self.inner, adapter_id, adapter_version)
    }

    /// Gives the core a scoped, non-owning view of transient content.
    ///
    /// This prevents the IPC API from handing prompt ownership to retry queues
    /// or durable layers. The wrapper zeroizes prompt/session bytes after the
    /// callback and on every error/drop path.
    pub fn with_contract<R>(&self, use_input: impl FnOnce(&PromptInput) -> R) -> R {
        use_input(&self.inner)
    }
}

fn validate_prompt_input_for_adapter(
    input: &PromptInput,
    adapter_id: &str,
    adapter_version: &str,
) -> Result<(), IpcError> {
    input.validate().map_err(|_| IpcError::InvalidFrame)?;
    if input.source.adapter_id != adapter_id || input.source.adapter_version != adapter_version {
        return Err(IpcError::InvalidAdapterIdentity);
    }
    let role = AdapterRole::from_adapter_id(adapter_id)?;
    if adapter_version != role.supported_version() || !source_tuple_is_allowed(role, &input.source)
    {
        return Err(IpcError::InvalidAdapterIdentity);
    }
    Ok(())
}

fn source_tuple_is_allowed(role: AdapterRole, source: &SourceContext) -> bool {
    match role {
        AdapterRole::BrowserHost => {
            source.surface == SourceSurface::Browser
                && source.capture_method == CaptureMethod::BrowserExtension
                && matches!(
                    source.family,
                    SourceFamily::Chatgpt
                        | SourceFamily::Gemini
                        | SourceFamily::Grok
                        | SourceFamily::Deepseek
                        | SourceFamily::Perplexity
                        | SourceFamily::Copilot
                        | SourceFamily::Browser
                        | SourceFamily::OtherVersioned
                )
        }
        AdapterRole::ClaudeHook => {
            source.family == SourceFamily::Claude
                && matches!(
                    source.surface,
                    SourceSurface::Cli | SourceSurface::TerminalHost
                )
                && source.capture_method == CaptureMethod::OfficialHook
        }
        AdapterRole::Cli => {
            source.family == SourceFamily::Measurably
                && source.surface == SourceSurface::Cli
                && source.capture_method == CaptureMethod::CliExplicit
        }
        AdapterRole::CodexHook => {
            source.family == SourceFamily::Codex
                && matches!(
                    source.surface,
                    SourceSurface::Cli | SourceSurface::TerminalHost
                )
                && source.capture_method == CaptureMethod::OfficialHook
        }
        AdapterRole::Desktop => {
            source.family == SourceFamily::Measurably
                && matches!(
                    (&source.surface, &source.capture_method),
                    (SourceSurface::Desktop, CaptureMethod::ExplicitEditor)
                        | (SourceSurface::ExplicitEditor, CaptureMethod::ExplicitEditor)
                        | (SourceSurface::Desktop, CaptureMethod::NativeAccessibility)
                )
        }
    }
}

impl Drop for TransientPromptInput {
    fn drop(&mut self) {
        zeroize_prompt_input(&mut self.inner);
    }
}

fn zeroize_prompt_input(input: &mut PromptInput) {
    input.prompt.zeroize();
    if let Some(session_ref) = &mut input.session_ref {
        session_ref.zeroize();
    }
}

struct SensitiveString(String);

impl SensitiveString {
    fn take(mut self) -> String {
        std::mem::take(&mut self.0)
    }
}

impl Drop for SensitiveString {
    fn drop(&mut self) {
        self.0.zeroize();
    }
}

impl<'de> Deserialize<'de> for SensitiveString {
    fn deserialize<D>(deserializer: D) -> Result<Self, D::Error>
    where
        D: Deserializer<'de>,
    {
        String::deserialize(deserializer).map(Self)
    }
}

/// Opaque authenticated ciphertext carried by an Evaluate request.
///
/// Neither the base64 ciphertext nor nonce is exposed through accessors, and
/// both backing strings are cleared when the request is dropped.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SealedPromptInput {
    nonce: SensitiveString,
    ciphertext: SensitiveString,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct TransientPromptInputWire {
    protocol_version: String,
    event_id: String,
    occurred_at_ms: u64,
    source: SourceContext,
    session_ref: Option<SensitiveString>,
    prompt: SensitiveString,
}

impl<'de> Deserialize<'de> for TransientPromptInput {
    fn deserialize<D>(deserializer: D) -> Result<Self, D::Error>
    where
        D: Deserializer<'de>,
    {
        let wire = TransientPromptInputWire::deserialize(deserializer)?;
        let mut input = PromptInput {
            protocol_version: wire.protocol_version,
            event_id: wire.event_id,
            occurred_at_ms: wire.occurred_at_ms,
            source: wire.source,
            session_ref: wire.session_ref.map(SensitiveString::take),
            prompt: wire.prompt.take(),
        };
        if input.validate().is_err() {
            zeroize_prompt_input(&mut input);
            return Err(serde::de::Error::custom("invalid transient input"));
        }
        Ok(Self { inner: input })
    }
}

#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "snake_case", deny_unknown_fields)]
pub enum ClientMessageV2 {
    Hello {
        protocol_version: String,
        adapter_id: String,
        adapter_version: String,
        client_nonce: String,
    },
    Authenticate {
        protocol_version: String,
        challenge_id: String,
        proof: String,
    },
    Health {
        protocol_version: String,
        connection_id: String,
        sequence: u64,
        authentication: String,
    },
    Evaluate {
        protocol_version: String,
        connection_id: String,
        sequence: u64,
        sealed: SealedPromptInput,
    },
    History {
        protocol_version: String,
        connection_id: String,
        sequence: u64,
        limit: u16,
        authentication: String,
    },
}

impl ClientMessageV2 {
    pub fn required_capability(&self) -> Option<AgentCapability> {
        match self {
            Self::Hello { .. } | Self::Authenticate { .. } => None,
            Self::Health { .. } => Some(AgentCapability::Health),
            Self::Evaluate { .. } => Some(AgentCapability::Evaluate),
            Self::History { .. } => Some(AgentCapability::History),
        }
    }

    /// Returns only the routing fields needed for authenticated sequence and
    /// capability checks; transient content is deliberately excluded.
    pub fn authenticated_metadata(&self) -> Option<AuthenticatedRequestMetadata<'_>> {
        let (protocol_version, connection_id, sequence) = match self {
            Self::Health {
                protocol_version,
                connection_id,
                sequence,
                ..
            }
            | Self::Evaluate {
                protocol_version,
                connection_id,
                sequence,
                ..
            }
            | Self::History {
                protocol_version,
                connection_id,
                sequence,
                ..
            } => (protocol_version, connection_id, *sequence),
            Self::Hello { .. } | Self::Authenticate { .. } => return None,
        };
        Some(AuthenticatedRequestMetadata {
            protocol_version,
            connection_id,
            sequence,
            capability: self.required_capability()?,
        })
    }

    /// Validates content and role binding after the server has authenticated
    /// the exact adapter identity and version.
    pub fn validate_for_authenticated_adapter(
        &self,
        adapter_id: &str,
        adapter_version: &str,
    ) -> Result<(), IpcError> {
        match self {
            Self::Evaluate { .. } => {
                let role = AdapterRole::from_adapter_id(adapter_id)?;
                if adapter_version != role.supported_version() {
                    return Err(IpcError::InvalidAdapterIdentity);
                }
                Ok(())
            }
            Self::History { limit, .. } if *limit == 0 || *limit > MAX_HISTORY_ITEMS => {
                Err(IpcError::InvalidFrame)
            }
            _ => Ok(()),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct AuthenticatedRequestMetadata<'a> {
    pub protocol_version: &'a str,
    pub connection_id: &'a str,
    pub sequence: u64,
    pub capability: AgentCapability,
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct EvaluationResult {
    event: Box<PromptEvaluatedEventV1>,
    coaching: CoachingResultV1,
}

impl EvaluationResult {
    pub fn new(
        event: PromptEvaluatedEventV1,
        coaching: CoachingResultV1,
    ) -> Result<Self, IpcError> {
        let result = Self {
            event: Box::new(event),
            coaching,
        };
        result.validate()?;
        Ok(result)
    }

    pub fn event(&self) -> &PromptEvaluatedEventV1 {
        &self.event
    }

    pub fn coaching(&self) -> &CoachingResultV1 {
        &self.coaching
    }

    fn validate(&self) -> Result<(), IpcError> {
        self.event.validate().map_err(|_| IpcError::InvalidFrame)?;
        self.coaching
            .validate()
            .map_err(|_| IpcError::InvalidFrame)?;
        let expected = self
            .event
            .content_free_coaching()
            .map_err(|_| IpcError::InvalidFrame)?;
        if self.coaching != expected {
            return Err(IpcError::InvalidFrame);
        }
        let bytes = serde_json::to_vec(self).map_err(|_| IpcError::InvalidFrame)?;
        if bytes.len() > MAX_EVALUATION_RESULT_BYTES {
            return Err(IpcError::PayloadTooLarge);
        }
        Ok(())
    }
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct HistoryPage {
    events: Vec<PromptEvaluatedEventV1>,
}

impl HistoryPage {
    pub fn new(events: Vec<PromptEvaluatedEventV1>) -> Result<Self, IpcError> {
        let page = Self { events };
        page.validate()?;
        Ok(page)
    }

    pub fn events(&self) -> &[PromptEvaluatedEventV1] {
        &self.events
    }

    pub fn into_events(self) -> Vec<PromptEvaluatedEventV1> {
        self.events
    }

    fn validate(&self) -> Result<(), IpcError> {
        if self.events.len() > usize::from(MAX_HISTORY_ITEMS) {
            return Err(IpcError::InvalidFrame);
        }
        for (index, event) in self.events.iter().enumerate() {
            event.validate().map_err(|_| IpcError::InvalidFrame)?;
            if self.events[..index]
                .iter()
                .any(|previous| previous.event_id() == event.event_id())
            {
                return Err(IpcError::InvalidFrame);
            }
        }
        let bytes = serde_json::to_vec(self).map_err(|_| IpcError::InvalidFrame)?;
        if bytes.len() > MAX_HISTORY_PAGE_BYTES {
            return Err(IpcError::PayloadTooLarge);
        }
        Ok(())
    }
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
#[serde(tag = "type", rename_all = "snake_case", deny_unknown_fields)]
pub enum ServerMessageV2 {
    Challenge {
        protocol_version: String,
        challenge_id: String,
        challenge: String,
        server_proof: String,
        expires_in_ms: u64,
    },
    Authenticated {
        protocol_version: String,
        connection_id: String,
        role: AdapterRole,
        capabilities: Vec<AgentCapability>,
        max_frame_bytes: usize,
        max_requests_per_connection: u16,
        max_history_items: u16,
        next_sequence: u64,
        server_finished: String,
    },
    Health {
        protocol_version: String,
        connection_id: String,
        encrypted_store: ComponentStatus,
        adapter_authentication: ComponentStatus,
        next_sequence: u64,
        authentication: String,
    },
    Evaluated {
        protocol_version: String,
        connection_id: String,
        result: EvaluationResult,
        next_sequence: u64,
        authentication: String,
    },
    DuplicateAccepted {
        protocol_version: String,
        connection_id: String,
        result: EvaluationResult,
        next_sequence: u64,
        authentication: String,
    },
    History {
        protocol_version: String,
        connection_id: String,
        page: HistoryPage,
        next_sequence: u64,
        authentication: String,
    },
    AuthenticatedError {
        protocol_version: String,
        connection_id: String,
        next_sequence: u64,
        code: ErrorCodeV2,
        authentication: String,
    },
    Error {
        code: ErrorCodeV2,
    },
}

#[derive(Debug, Clone, Copy, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum ErrorCodeV2 {
    InvalidFrame,
    PayloadTooLarge,
    UnsupportedContract,
    UnauthenticatedAdapter,
    HandshakeFailed,
    ChallengeExpired,
    ReplayDetected,
    SessionLimitReached,
    CapabilityDenied,
    InvalidRequest,
    IdempotencyConflict,
    CoreUnavailable,
}

fn adapter_role_label(role: AdapterRole) -> &'static [u8] {
    match role {
        AdapterRole::BrowserHost => b"browser_host",
        AdapterRole::ClaudeHook => b"claude_hook",
        AdapterRole::Cli => b"cli",
        AdapterRole::CodexHook => b"codex_hook",
        AdapterRole::Desktop => b"desktop",
    }
}

fn record_authentication_tag_v2(
    key: &[u8],
    direction: &[u8],
    connection_id: &str,
    sequence: u64,
    kind: &[u8],
    body: &[u8],
) -> Result<String, IpcError> {
    validate_authentication_value(connection_id)?;
    let mut mac =
        <HmacSha256 as Mac>::new_from_slice(key).map_err(|_| IpcError::InvalidAuthentication)?;
    update_record_authentication_mac_v2(&mut mac, direction, connection_id, sequence, kind, body);
    Ok(URL_SAFE_NO_PAD.encode(mac.finalize().into_bytes()))
}

fn update_record_authentication_mac_v2(
    mac: &mut HmacSha256,
    direction: &[u8],
    connection_id: &str,
    sequence: u64,
    kind: &[u8],
    body: &[u8],
) {
    let sequence = sequence.to_be_bytes();
    for value in [
        RECORD_AUTH_DOMAIN_V2,
        direction,
        AGENT_IPC_PROTOCOL_VERSION_V2.as_bytes(),
        connection_id.as_bytes(),
        sequence.as_slice(),
        kind,
        body,
    ] {
        mac.update(&(value.len() as u64).to_be_bytes());
        mac.update(value);
    }
}

fn verify_record_authentication_v2(
    key: &[u8],
    direction: &[u8],
    connection_id: &str,
    sequence: u64,
    kind: &[u8],
    body: &[u8],
    authentication: &str,
) -> Result<(), IpcError> {
    validate_authentication_value(connection_id)?;
    let supplied = URL_SAFE_NO_PAD
        .decode(authentication)
        .map_err(|_| IpcError::InvalidAuthentication)?;
    if supplied.len() != AUTH_VALUE_BYTES {
        return Err(IpcError::InvalidAuthentication);
    }
    let mut mac =
        <HmacSha256 as Mac>::new_from_slice(key).map_err(|_| IpcError::InvalidAuthentication)?;
    update_record_authentication_mac_v2(&mut mac, direction, connection_id, sequence, kind, body);
    mac.verify_slice(&supplied)
        .map_err(|_| IpcError::InvalidAuthentication)
}

pub fn create_authentication_proof_v2(
    secret: &[u8; AUTH_VALUE_BYTES],
    binding: &AuthenticationBinding<'_>,
) -> Result<String, IpcError> {
    create_role_proof_v2(secret, CLIENT_AUTH_DOMAIN_V2, binding)
}

pub fn verify_authentication_proof_v2(
    secret: &[u8; AUTH_VALUE_BYTES],
    binding: &AuthenticationBinding<'_>,
    encoded_proof: &str,
) -> Result<(), IpcError> {
    verify_role_proof_v2(secret, CLIENT_AUTH_DOMAIN_V2, binding, encoded_proof)
}

pub fn create_server_authentication_proof_v2(
    secret: &[u8; AUTH_VALUE_BYTES],
    binding: &AuthenticationBinding<'_>,
) -> Result<String, IpcError> {
    create_role_proof_v2(secret, SERVER_AUTH_DOMAIN_V2, binding)
}

pub fn verify_server_authentication_proof_v2(
    secret: &[u8; AUTH_VALUE_BYTES],
    binding: &AuthenticationBinding<'_>,
    encoded_proof: &str,
) -> Result<(), IpcError> {
    verify_role_proof_v2(secret, SERVER_AUTH_DOMAIN_V2, binding, encoded_proof)
}

fn create_role_proof_v2(
    secret: &[u8; AUTH_VALUE_BYTES],
    domain: &[u8],
    binding: &AuthenticationBinding<'_>,
) -> Result<String, IpcError> {
    validate_v2_binding(binding)?;
    let mut mac =
        <HmacSha256 as Mac>::new_from_slice(secret).map_err(|_| IpcError::InvalidAuthentication)?;
    update_v2_mac(&mut mac, domain, binding);
    Ok(URL_SAFE_NO_PAD.encode(mac.finalize().into_bytes()))
}

fn verify_role_proof_v2(
    secret: &[u8; AUTH_VALUE_BYTES],
    domain: &[u8],
    binding: &AuthenticationBinding<'_>,
    encoded_proof: &str,
) -> Result<(), IpcError> {
    validate_v2_binding(binding)?;
    if encoded_proof.is_empty() || encoded_proof.len() > MAX_AUTH_VALUE_BYTES {
        return Err(IpcError::InvalidAuthentication);
    }
    let proof = URL_SAFE_NO_PAD
        .decode(encoded_proof)
        .map_err(|_| IpcError::InvalidAuthentication)?;
    let mut mac =
        <HmacSha256 as Mac>::new_from_slice(secret).map_err(|_| IpcError::InvalidAuthentication)?;
    update_v2_mac(&mut mac, domain, binding);
    mac.verify_slice(&proof)
        .map_err(|_| IpcError::InvalidAuthentication)
}

fn validate_v2_binding(binding: &AuthenticationBinding<'_>) -> Result<(), IpcError> {
    validate_authentication_value(binding.challenge_id)?;
    validate_authentication_value(binding.challenge)?;
    validate_authentication_value(binding.client_nonce)?;
    let role = AdapterRole::from_adapter_id(binding.adapter_id)?;
    if role.adapter_id() != binding.adapter_id
        || binding.adapter_version != role.supported_version()
        || measurably_contracts::validate_adapter_identity(
            binding.adapter_id,
            binding.adapter_version,
        )
        .is_err()
    {
        return Err(IpcError::InvalidAuthentication);
    }
    Ok(())
}

fn update_v2_mac(mac: &mut HmacSha256, domain: &[u8], binding: &AuthenticationBinding<'_>) {
    for value in [
        domain,
        AGENT_IPC_PROTOCOL_VERSION_V2.as_bytes(),
        binding.challenge_id.as_bytes(),
        binding.challenge.as_bytes(),
        binding.client_nonce.as_bytes(),
        binding.adapter_id.as_bytes(),
        binding.adapter_version.as_bytes(),
    ] {
        mac.update(&(value.len() as u32).to_be_bytes());
        mac.update(value);
    }
}

/// A v2 session key derived from the role credential and authenticated
/// challenge transcript. It cannot be copied, logged, serialized, or exposed.
pub struct SessionKeysV2 {
    client_to_server: Zeroizing<[u8; AUTH_VALUE_BYTES]>,
    server_to_client: Zeroizing<[u8; AUTH_VALUE_BYTES]>,
}

#[derive(Serialize)]
struct ServerFinishedPayload<'a> {
    role: AdapterRole,
    capabilities: &'a [AgentCapability],
    max_frame_bytes: usize,
    max_requests_per_connection: u16,
    max_history_items: u16,
    next_sequence: u64,
}

fn server_finished_payload(role: AdapterRole) -> ServerFinishedPayload<'static> {
    ServerFinishedPayload {
        role,
        capabilities: role.capabilities(),
        max_frame_bytes: MAX_FRAME_BYTES,
        max_requests_per_connection: MAX_REQUESTS_PER_CONNECTION,
        max_history_items: MAX_HISTORY_ITEMS,
        next_sequence: 1,
    }
}

pub fn create_server_finished_v2(
    session_keys: &SessionKeysV2,
    connection_id: &str,
    role: AdapterRole,
) -> Result<String, IpcError> {
    let body = Zeroizing::new(
        serde_json::to_vec(&server_finished_payload(role)).map_err(|_| IpcError::InvalidFrame)?,
    );
    record_authentication_tag_v2(
        session_keys.server_to_client.as_ref(),
        SERVER_TO_CLIENT_DIRECTION_V2,
        connection_id,
        0,
        SERVER_FINISHED_DOMAIN_V2,
        body.as_slice(),
    )
}

fn verify_server_finished_v2(
    session_keys: &SessionKeysV2,
    connection_id: &str,
    role: AdapterRole,
    authentication: &str,
) -> Result<(), IpcError> {
    let body = Zeroizing::new(
        serde_json::to_vec(&server_finished_payload(role)).map_err(|_| IpcError::InvalidFrame)?,
    );
    verify_record_authentication_v2(
        session_keys.server_to_client.as_ref(),
        SERVER_TO_CLIENT_DIRECTION_V2,
        connection_id,
        0,
        SERVER_FINISHED_DOMAIN_V2,
        body.as_slice(),
        authentication,
    )
}

fn client_request_authentication_v2(
    session_keys: &SessionKeysV2,
    connection_id: &str,
    sequence: u64,
    kind: &[u8],
    body: &[u8],
) -> Result<String, IpcError> {
    record_authentication_tag_v2(
        session_keys.client_to_server.as_ref(),
        CLIENT_TO_SERVER_DIRECTION_V2,
        connection_id,
        sequence,
        kind,
        body,
    )
}

pub fn verify_client_request_authentication_v2(
    request: &ClientMessageV2,
    session_keys: &SessionKeysV2,
) -> Result<(), IpcError> {
    match request {
        ClientMessageV2::Health {
            connection_id,
            sequence,
            authentication,
            ..
        } => verify_record_authentication_v2(
            session_keys.client_to_server.as_ref(),
            CLIENT_TO_SERVER_DIRECTION_V2,
            connection_id,
            *sequence,
            b"health",
            &[],
            authentication,
        ),
        ClientMessageV2::History {
            connection_id,
            sequence,
            limit,
            authentication,
            ..
        } => verify_record_authentication_v2(
            session_keys.client_to_server.as_ref(),
            CLIENT_TO_SERVER_DIRECTION_V2,
            connection_id,
            *sequence,
            b"history",
            &limit.to_be_bytes(),
            authentication,
        ),
        ClientMessageV2::Evaluate { .. } => Ok(()),
        ClientMessageV2::Hello { .. } | ClientMessageV2::Authenticate { .. } => {
            Err(IpcError::InvalidClientState)
        }
    }
}

fn server_record_authentication_v2(
    session_keys: &SessionKeysV2,
    connection_id: &str,
    sequence: u64,
    kind: &[u8],
    body: &[u8],
) -> Result<String, IpcError> {
    record_authentication_tag_v2(
        session_keys.server_to_client.as_ref(),
        SERVER_TO_CLIENT_DIRECTION_V2,
        connection_id,
        sequence,
        kind,
        body,
    )
}

fn verify_server_record_authentication_v2(
    session_keys: &SessionKeysV2,
    connection_id: &str,
    sequence: u64,
    kind: &[u8],
    body: &[u8],
    authentication: &str,
) -> Result<(), IpcError> {
    verify_record_authentication_v2(
        session_keys.server_to_client.as_ref(),
        SERVER_TO_CLIENT_DIRECTION_V2,
        connection_id,
        sequence,
        kind,
        body,
        authentication,
    )
}

impl ServerMessageV2 {
    pub fn authenticated_health(
        session_keys: &SessionKeysV2,
        connection_id: &str,
        next_sequence: u64,
    ) -> Result<Self, IpcError> {
        let body = serde_json::to_vec(&(ComponentStatus::Ready, ComponentStatus::Ready))
            .map_err(|_| IpcError::InvalidFrame)?;
        let authentication = server_record_authentication_v2(
            session_keys,
            connection_id,
            next_sequence,
            b"health",
            &body,
        )?;
        Ok(Self::Health {
            protocol_version: AGENT_IPC_PROTOCOL_VERSION_V2.to_owned(),
            connection_id: connection_id.to_owned(),
            encrypted_store: ComponentStatus::Ready,
            adapter_authentication: ComponentStatus::Ready,
            next_sequence,
            authentication,
        })
    }

    pub fn authenticated_evaluated(
        session_keys: &SessionKeysV2,
        connection_id: &str,
        next_sequence: u64,
        result: EvaluationResult,
    ) -> Result<Self, IpcError> {
        result.validate()?;
        let body = serde_json::to_vec(&result).map_err(|_| IpcError::InvalidFrame)?;
        let authentication = server_record_authentication_v2(
            session_keys,
            connection_id,
            next_sequence,
            b"evaluated",
            &body,
        )?;
        Ok(Self::Evaluated {
            protocol_version: AGENT_IPC_PROTOCOL_VERSION_V2.to_owned(),
            connection_id: connection_id.to_owned(),
            result,
            next_sequence,
            authentication,
        })
    }

    pub fn authenticated_duplicate(
        session_keys: &SessionKeysV2,
        connection_id: &str,
        next_sequence: u64,
        result: EvaluationResult,
    ) -> Result<Self, IpcError> {
        result.validate()?;
        let body = serde_json::to_vec(&result).map_err(|_| IpcError::InvalidFrame)?;
        let authentication = server_record_authentication_v2(
            session_keys,
            connection_id,
            next_sequence,
            b"duplicate_accepted",
            &body,
        )?;
        Ok(Self::DuplicateAccepted {
            protocol_version: AGENT_IPC_PROTOCOL_VERSION_V2.to_owned(),
            connection_id: connection_id.to_owned(),
            result,
            next_sequence,
            authentication,
        })
    }

    pub fn authenticated_history(
        session_keys: &SessionKeysV2,
        connection_id: &str,
        next_sequence: u64,
        page: HistoryPage,
    ) -> Result<Self, IpcError> {
        page.validate()?;
        let body = serde_json::to_vec(&page).map_err(|_| IpcError::InvalidFrame)?;
        let authentication = server_record_authentication_v2(
            session_keys,
            connection_id,
            next_sequence,
            b"history",
            &body,
        )?;
        Ok(Self::History {
            protocol_version: AGENT_IPC_PROTOCOL_VERSION_V2.to_owned(),
            connection_id: connection_id.to_owned(),
            page,
            next_sequence,
            authentication,
        })
    }

    pub fn authenticated_error(
        session_keys: &SessionKeysV2,
        connection_id: &str,
        next_sequence: u64,
        code: ErrorCodeV2,
    ) -> Result<Self, IpcError> {
        let body = serde_json::to_vec(&code).map_err(|_| IpcError::InvalidFrame)?;
        let authentication = server_record_authentication_v2(
            session_keys,
            connection_id,
            next_sequence,
            b"error",
            &body,
        )?;
        Ok(Self::AuthenticatedError {
            protocol_version: AGENT_IPC_PROTOCOL_VERSION_V2.to_owned(),
            connection_id: connection_id.to_owned(),
            next_sequence,
            code,
            authentication,
        })
    }
}

pub fn derive_session_encryption_key_v2(
    secret: &[u8; AUTH_VALUE_BYTES],
    binding: &AuthenticationBinding<'_>,
) -> Result<SessionKeysV2, IpcError> {
    validate_v2_binding(binding)?;
    let mut transcript = Sha256::new();
    for value in [
        SESSION_TRANSCRIPT_DOMAIN_V2,
        AGENT_IPC_PROTOCOL_VERSION_V2.as_bytes(),
        binding.challenge_id.as_bytes(),
        binding.challenge.as_bytes(),
        binding.client_nonce.as_bytes(),
        binding.adapter_id.as_bytes(),
        binding.adapter_version.as_bytes(),
    ] {
        transcript.update((value.len() as u32).to_be_bytes());
        transcript.update(value);
    }
    let mut transcript_hash: [u8; AUTH_VALUE_BYTES] = transcript.finalize().into();
    let hkdf = Hkdf::<Sha256>::new(Some(&transcript_hash), secret);
    let mut client_to_server = Zeroizing::new([0_u8; AUTH_VALUE_BYTES]);
    let mut server_to_client = Zeroizing::new([0_u8; AUTH_VALUE_BYTES]);
    let result = hkdf
        .expand(CLIENT_TO_SERVER_KEY_DOMAIN_V2, client_to_server.as_mut())
        .and_then(|_| hkdf.expand(SERVER_TO_CLIENT_KEY_DOMAIN_V2, server_to_client.as_mut()))
        .map_err(|_| IpcError::InvalidAuthentication);
    transcript_hash.zeroize();
    result?;
    Ok(SessionKeysV2 {
        client_to_server,
        server_to_client,
    })
}

fn evaluate_aad(
    connection_id: &str,
    sequence: u64,
    role: AdapterRole,
    adapter_id: &str,
    adapter_version: &str,
) -> Zeroizing<Vec<u8>> {
    let sequence_bytes = sequence.to_be_bytes();
    let role_label = adapter_role_label(role);
    let mut aad = Zeroizing::new(Vec::with_capacity(256));
    for value in [
        EVALUATE_AAD_DOMAIN_V2,
        AGENT_IPC_PROTOCOL_VERSION_V2.as_bytes(),
        connection_id.as_bytes(),
        sequence_bytes.as_slice(),
        role_label,
        adapter_id.as_bytes(),
        adapter_version.as_bytes(),
    ] {
        aad.extend_from_slice(&(value.len() as u32).to_be_bytes());
        aad.extend_from_slice(value);
    }
    aad
}

fn seal_prompt_input_v2(
    input: &PromptInput,
    session_keys: &SessionKeysV2,
    connection_id: &str,
    sequence: u64,
    role: AdapterRole,
    adapter_id: &str,
    adapter_version: &str,
) -> Result<(Zeroizing<String>, Zeroizing<String>), IpcError> {
    let mut plaintext = Zeroizing::new(
        serde_json::to_vec(&OutboundPromptInput::from(input))
            .map_err(|_| IpcError::InvalidFrame)?,
    );
    let mut nonce = Zeroizing::new([0_u8; AEAD_NONCE_BYTES]);
    getrandom::fill(nonce.as_mut()).map_err(|_| IpcError::InvalidAuthentication)?;
    seal_prompt_input_with_nonce_v2(
        &mut plaintext,
        &nonce,
        session_keys,
        connection_id,
        sequence,
        role,
        adapter_id,
        adapter_version,
    )?;
    let nonce = Zeroizing::new(URL_SAFE_NO_PAD.encode(nonce.as_ref()));
    let ciphertext = Zeroizing::new(URL_SAFE_NO_PAD.encode(plaintext.as_slice()));
    Ok((nonce, ciphertext))
}

#[allow(clippy::too_many_arguments)]
fn seal_prompt_input_with_nonce_v2(
    plaintext: &mut Vec<u8>,
    nonce: &[u8; AEAD_NONCE_BYTES],
    session_keys: &SessionKeysV2,
    connection_id: &str,
    sequence: u64,
    role: AdapterRole,
    adapter_id: &str,
    adapter_version: &str,
) -> Result<(), IpcError> {
    let cipher = ChaCha20Poly1305::new_from_slice(session_keys.client_to_server.as_ref())
        .map_err(|_| IpcError::InvalidAuthentication)?;
    let aad = evaluate_aad(connection_id, sequence, role, adapter_id, adapter_version);
    let mut tag = cipher
        .encrypt_in_place_detached(
            Nonce::from_slice(nonce),
            aad.as_slice(),
            plaintext.as_mut_slice(),
        )
        .map_err(|_| IpcError::InvalidAuthentication)?;
    plaintext.extend_from_slice(tag.as_slice());
    tag.as_mut_slice().zeroize();
    Ok(())
}

#[allow(clippy::too_many_arguments)]
pub fn open_sealed_prompt_input_v2(
    sealed: SealedPromptInput,
    session_keys: &SessionKeysV2,
    connection_id: &str,
    sequence: u64,
    role: AdapterRole,
    adapter_id: &str,
    adapter_version: &str,
) -> Result<TransientPromptInput, IpcError> {
    let mut nonce = Zeroizing::new(
        URL_SAFE_NO_PAD
            .decode(sealed.nonce.0.as_bytes())
            .map_err(|_| IpcError::InvalidAuthentication)?,
    );
    if nonce.len() != AEAD_NONCE_BYTES {
        return Err(IpcError::InvalidAuthentication);
    }
    let mut ciphertext = Zeroizing::new(
        URL_SAFE_NO_PAD
            .decode(sealed.ciphertext.0.as_bytes())
            .map_err(|_| IpcError::InvalidAuthentication)?,
    );
    if ciphertext.len() < AEAD_TAG_BYTES {
        return Err(IpcError::InvalidAuthentication);
    }
    let cipher = ChaCha20Poly1305::new_from_slice(session_keys.client_to_server.as_ref())
        .map_err(|_| IpcError::InvalidAuthentication)?;
    let aad = evaluate_aad(connection_id, sequence, role, adapter_id, adapter_version);
    let tag_offset = ciphertext.len() - AEAD_TAG_BYTES;
    let mut tag_bytes = Zeroizing::new([0_u8; AEAD_TAG_BYTES]);
    tag_bytes.copy_from_slice(&ciphertext[tag_offset..]);
    ciphertext.truncate(tag_offset);
    cipher
        .decrypt_in_place_detached(
            Nonce::from_slice(nonce.as_slice()),
            aad.as_slice(),
            ciphertext.as_mut_slice(),
            Tag::from_slice(tag_bytes.as_slice()),
        )
        .map_err(|_| IpcError::InvalidAuthentication)?;
    nonce.zeroize();
    let input: TransientPromptInput =
        serde_json::from_slice(ciphertext.as_slice()).map_err(|_| IpcError::InvalidFrame)?;
    input.validate_for_adapter(adapter_id, adapter_version)?;
    Ok(input)
}

/// An outbound v2 JSON body. It intentionally exposes no byte accessor and has
/// no `Debug`, `Clone`, or `Serialize` implementation.
pub struct EncodedClientRequestV2 {
    body: Zeroizing<Vec<u8>>,
}

pub fn write_encoded_client_request_v2(
    writer: &mut impl Write,
    request: EncodedClientRequestV2,
) -> Result<(), IpcError> {
    write_frame(writer, request.body.as_slice())
}

pub fn read_client_message_v2(reader: &mut impl Read) -> Result<Option<ClientMessageV2>, IpcError> {
    let Some(body) = read_frame(reader)? else {
        return Ok(None);
    };
    let body = Zeroizing::new(body);
    serde_json::from_slice(&body)
        .map(Some)
        .map_err(|_| IpcError::InvalidFrame)
}

pub fn read_server_message_v2(reader: &mut impl Read) -> Result<Option<ServerMessageV2>, IpcError> {
    let Some(body) = read_frame(reader)? else {
        return Ok(None);
    };
    serde_json::from_slice(&body)
        .map(Some)
        .map_err(|_| IpcError::InvalidFrame)
}

pub fn write_server_message_v2(
    writer: &mut impl Write,
    response: &ServerMessageV2,
) -> Result<(), IpcError> {
    validate_server_message_v2(response)?;
    let body = serde_json::to_vec(response).map_err(|_| IpcError::InvalidFrame)?;
    write_frame(writer, &body)
}

fn validate_server_message_v2(response: &ServerMessageV2) -> Result<(), IpcError> {
    match response {
        ServerMessageV2::Challenge {
            protocol_version,
            challenge_id,
            challenge,
            server_proof,
            expires_in_ms,
        } => {
            if protocol_version != AGENT_IPC_PROTOCOL_VERSION_V2
                || *expires_in_ms != CHALLENGE_TTL_MS
            {
                return Err(IpcError::UnsupportedContract);
            }
            validate_authentication_value(challenge_id)?;
            validate_authentication_value(challenge)?;
            validate_authentication_value(server_proof)
        }
        ServerMessageV2::Authenticated {
            protocol_version,
            connection_id,
            role,
            capabilities,
            max_frame_bytes,
            max_requests_per_connection,
            max_history_items,
            next_sequence,
            server_finished,
        } => {
            if protocol_version != AGENT_IPC_PROTOCOL_VERSION_V2
                || capabilities.as_slice() != role.capabilities()
                || *max_frame_bytes != MAX_FRAME_BYTES
                || *max_requests_per_connection != MAX_REQUESTS_PER_CONNECTION
                || *max_history_items != MAX_HISTORY_ITEMS
                || *next_sequence != 1
            {
                return Err(IpcError::UnsupportedContract);
            }
            validate_authentication_value(connection_id)?;
            validate_authentication_value(server_finished)
        }
        ServerMessageV2::Health {
            protocol_version,
            connection_id,
            authentication,
            ..
        } => {
            if protocol_version != AGENT_IPC_PROTOCOL_VERSION_V2 {
                return Err(IpcError::UnsupportedContract);
            }
            validate_authentication_value(connection_id)?;
            validate_authentication_value(authentication)
        }
        ServerMessageV2::Evaluated {
            protocol_version,
            connection_id,
            result,
            authentication,
            ..
        }
        | ServerMessageV2::DuplicateAccepted {
            protocol_version,
            connection_id,
            result,
            authentication,
            ..
        } => {
            if protocol_version != AGENT_IPC_PROTOCOL_VERSION_V2 {
                return Err(IpcError::UnsupportedContract);
            }
            validate_authentication_value(connection_id)?;
            validate_authentication_value(authentication)?;
            result.validate()
        }
        ServerMessageV2::History {
            protocol_version,
            connection_id,
            page,
            authentication,
            ..
        } => {
            if protocol_version != AGENT_IPC_PROTOCOL_VERSION_V2 {
                return Err(IpcError::UnsupportedContract);
            }
            validate_authentication_value(connection_id)?;
            validate_authentication_value(authentication)?;
            page.validate()
        }
        ServerMessageV2::AuthenticatedError {
            protocol_version,
            connection_id,
            authentication,
            ..
        } => {
            if protocol_version != AGENT_IPC_PROTOCOL_VERSION_V2 {
                return Err(IpcError::UnsupportedContract);
            }
            validate_authentication_value(connection_id)?;
            validate_authentication_value(authentication)
        }
        ServerMessageV2::Error { .. } => Ok(()),
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AgentIpcV2ClientPhase {
    Ready,
    AwaitingChallenge,
    AwaitingAuthentication,
    Authenticated,
    AwaitingHealth,
    AwaitingEvaluation,
    AwaitingHistory,
    Closed,
}

enum PendingRequest {
    Health,
    Evaluate { event_id: String },
    History { limit: u16 },
}

enum AgentIpcV2ClientState {
    Ready,
    AwaitingChallenge {
        client_nonce: String,
    },
    AwaitingAuthentication {
        session_keys: SessionKeysV2,
    },
    Authenticated {
        connection_id: String,
        next_sequence: u64,
        requests_issued: u16,
        pending: Option<PendingRequest>,
        session_keys: SessionKeysV2,
    },
    Closed,
}

pub struct AgentIpcV2Client {
    adapter_id: String,
    adapter_version: String,
    role: AdapterRole,
    authentication_secret: [u8; AUTH_VALUE_BYTES],
    state: AgentIpcV2ClientState,
}

impl AgentIpcV2Client {
    pub fn new(
        adapter_id: impl Into<String>,
        adapter_version: impl Into<String>,
        mut authentication_secret: [u8; AUTH_VALUE_BYTES],
    ) -> Result<Self, IpcError> {
        let adapter_id = adapter_id.into();
        let adapter_version = adapter_version.into();
        let role = match AdapterRole::from_adapter_id(&adapter_id) {
            Ok(role) => role,
            Err(error) => {
                authentication_secret.zeroize();
                return Err(error);
            }
        };
        if adapter_version != role.supported_version()
            || measurably_contracts::validate_adapter_identity(&adapter_id, &adapter_version)
                .is_err()
        {
            authentication_secret.zeroize();
            return Err(IpcError::InvalidAdapterIdentity);
        }
        if authentication_secret.iter().all(|byte| *byte == 0) {
            authentication_secret.zeroize();
            return Err(IpcError::InvalidAuthentication);
        }
        Ok(Self {
            adapter_id,
            adapter_version,
            role,
            authentication_secret,
            state: AgentIpcV2ClientState::Ready,
        })
    }

    pub fn role(&self) -> AdapterRole {
        self.role
    }

    pub fn phase(&self) -> AgentIpcV2ClientPhase {
        match &self.state {
            AgentIpcV2ClientState::Ready => AgentIpcV2ClientPhase::Ready,
            AgentIpcV2ClientState::AwaitingChallenge { .. } => {
                AgentIpcV2ClientPhase::AwaitingChallenge
            }
            AgentIpcV2ClientState::AwaitingAuthentication { .. } => {
                AgentIpcV2ClientPhase::AwaitingAuthentication
            }
            AgentIpcV2ClientState::Authenticated { pending: None, .. } => {
                AgentIpcV2ClientPhase::Authenticated
            }
            AgentIpcV2ClientState::Authenticated {
                pending: Some(PendingRequest::Health),
                ..
            } => AgentIpcV2ClientPhase::AwaitingHealth,
            AgentIpcV2ClientState::Authenticated {
                pending: Some(PendingRequest::Evaluate { .. }),
                ..
            } => AgentIpcV2ClientPhase::AwaitingEvaluation,
            AgentIpcV2ClientState::Authenticated {
                pending: Some(PendingRequest::History { .. }),
                ..
            } => AgentIpcV2ClientPhase::AwaitingHistory,
            AgentIpcV2ClientState::Closed => AgentIpcV2ClientPhase::Closed,
        }
    }

    pub fn begin_handshake(&mut self) -> Result<EncodedClientRequestV2, IpcError> {
        if !matches!(self.state, AgentIpcV2ClientState::Ready) {
            return self.close_with(IpcError::InvalidClientState);
        }
        let client_nonce = crate::random_authentication_value()?;
        let body = encode_outbound(&OutboundClientMessageV2::Hello {
            protocol_version: AGENT_IPC_PROTOCOL_VERSION_V2,
            adapter_id: &self.adapter_id,
            adapter_version: &self.adapter_version,
            client_nonce: &client_nonce,
        })?;
        self.state = AgentIpcV2ClientState::AwaitingChallenge {
            client_nonce: client_nonce.clone(),
        };
        Ok(body)
    }

    pub fn accept_challenge(
        &mut self,
        response: ServerMessageV2,
    ) -> Result<EncodedClientRequestV2, IpcError> {
        let previous = std::mem::replace(&mut self.state, AgentIpcV2ClientState::Closed);
        let AgentIpcV2ClientState::AwaitingChallenge { client_nonce } = previous else {
            return Err(IpcError::InvalidClientState);
        };
        let ServerMessageV2::Challenge {
            protocol_version,
            challenge_id,
            challenge,
            server_proof,
            expires_in_ms,
        } = response
        else {
            return match response {
                ServerMessageV2::Error { code } => Err(IpcError::ServerRejectedV2(code)),
                _ => Err(IpcError::InvalidServerMessage),
            };
        };
        if protocol_version != AGENT_IPC_PROTOCOL_VERSION_V2 || expires_in_ms != CHALLENGE_TTL_MS {
            return Err(IpcError::UnsupportedContract);
        }
        let binding = AuthenticationBinding {
            challenge_id: &challenge_id,
            challenge: &challenge,
            client_nonce: &client_nonce,
            adapter_id: &self.adapter_id,
            adapter_version: &self.adapter_version,
        };
        verify_server_authentication_proof_v2(&self.authentication_secret, &binding, &server_proof)
            .map_err(|_| IpcError::ServerAuthenticationFailed)?;
        let session_keys = derive_session_encryption_key_v2(&self.authentication_secret, &binding)?;
        let proof = create_authentication_proof_v2(&self.authentication_secret, &binding)?;
        let body = encode_outbound(&OutboundClientMessageV2::Authenticate {
            protocol_version: AGENT_IPC_PROTOCOL_VERSION_V2,
            challenge_id: &challenge_id,
            proof: &proof,
        })?;
        self.state = AgentIpcV2ClientState::AwaitingAuthentication { session_keys };
        Ok(body)
    }

    pub fn accept_authenticated(&mut self, response: ServerMessageV2) -> Result<(), IpcError> {
        let previous = std::mem::replace(&mut self.state, AgentIpcV2ClientState::Closed);
        let AgentIpcV2ClientState::AwaitingAuthentication { session_keys } = previous else {
            return Err(IpcError::InvalidClientState);
        };
        let ServerMessageV2::Authenticated {
            protocol_version,
            connection_id,
            role,
            capabilities,
            max_frame_bytes,
            max_requests_per_connection,
            max_history_items,
            next_sequence,
            server_finished,
        } = response
        else {
            return match response {
                ServerMessageV2::Error { code } => Err(IpcError::ServerRejectedV2(code)),
                _ => Err(IpcError::InvalidServerMessage),
            };
        };
        if protocol_version != AGENT_IPC_PROTOCOL_VERSION_V2
            || role != self.role
            || capabilities.as_slice() != self.role.capabilities()
            || max_frame_bytes != MAX_FRAME_BYTES
            || max_requests_per_connection != MAX_REQUESTS_PER_CONNECTION
            || max_history_items != MAX_HISTORY_ITEMS
            || next_sequence != 1
            || validate_authentication_value(&connection_id).is_err()
        {
            return Err(IpcError::UnsupportedContract);
        }
        verify_server_finished_v2(&session_keys, &connection_id, role, &server_finished)
            .map_err(|_| IpcError::ServerAuthenticationFailed)?;
        self.state = AgentIpcV2ClientState::Authenticated {
            connection_id,
            next_sequence,
            requests_issued: 0,
            pending: None,
            session_keys,
        };
        Ok(())
    }

    pub fn health_request(&mut self) -> Result<EncodedClientRequestV2, IpcError> {
        let (connection_id, sequence) =
            self.begin_request(AgentCapability::Health, PendingRequest::Health)?;
        let session_keys = match &self.state {
            AgentIpcV2ClientState::Authenticated { session_keys, .. } => session_keys,
            _ => return self.close_with(IpcError::InvalidClientState),
        };
        let authentication = client_request_authentication_v2(
            session_keys,
            &connection_id,
            sequence,
            b"health",
            &[],
        )?;
        encode_outbound(&OutboundClientMessageV2::Health {
            protocol_version: AGENT_IPC_PROTOCOL_VERSION_V2,
            connection_id: &connection_id,
            sequence,
            authentication: &authentication,
        })
    }

    pub fn evaluate_request(
        &mut self,
        input: TransientPromptInput,
    ) -> Result<EncodedClientRequestV2, IpcError> {
        self.evaluate_contract_request(&input.inner)
    }

    /// Encodes an already-scoped transient contract without taking ownership.
    /// The caller retains the `PromptInput`, whose `Drop` implementation clears
    /// prompt and source-session bytes after the request buffer is produced.
    pub fn evaluate_contract_request(
        &mut self,
        input: &PromptInput,
    ) -> Result<EncodedClientRequestV2, IpcError> {
        validate_prompt_input_for_adapter(input, &self.adapter_id, &self.adapter_version)?;
        let event_id = input.event_id.to_owned();
        let (connection_id, sequence) = self.begin_request(
            AgentCapability::Evaluate,
            PendingRequest::Evaluate { event_id },
        )?;
        let session_keys = match &self.state {
            AgentIpcV2ClientState::Authenticated { session_keys, .. } => session_keys,
            _ => return self.close_with(IpcError::InvalidClientState),
        };
        let (nonce, ciphertext) = seal_prompt_input_v2(
            input,
            session_keys,
            &connection_id,
            sequence,
            self.role,
            &self.adapter_id,
            &self.adapter_version,
        )?;
        encode_outbound(&OutboundClientMessageV2::Evaluate {
            protocol_version: AGENT_IPC_PROTOCOL_VERSION_V2,
            connection_id: &connection_id,
            sequence,
            sealed: OutboundSealedPromptInput {
                nonce: nonce.as_str(),
                ciphertext: ciphertext.as_str(),
            },
        })
    }

    pub fn history_request(&mut self, limit: u16) -> Result<EncodedClientRequestV2, IpcError> {
        if limit == 0 || limit > MAX_HISTORY_ITEMS {
            return Err(IpcError::InvalidFrame);
        }
        let (connection_id, sequence) =
            self.begin_request(AgentCapability::History, PendingRequest::History { limit })?;
        let session_keys = match &self.state {
            AgentIpcV2ClientState::Authenticated { session_keys, .. } => session_keys,
            _ => return self.close_with(IpcError::InvalidClientState),
        };
        let authentication = client_request_authentication_v2(
            session_keys,
            &connection_id,
            sequence,
            b"history",
            &limit.to_be_bytes(),
        )?;
        encode_outbound(&OutboundClientMessageV2::History {
            protocol_version: AGENT_IPC_PROTOCOL_VERSION_V2,
            connection_id: &connection_id,
            sequence,
            limit,
            authentication: &authentication,
        })
    }

    pub fn accept_health(&mut self, response: ServerMessageV2) -> Result<(), IpcError> {
        let (connection_id, expected_next_sequence, requests_issued, pending, session_keys) =
            self.take_pending()?;
        if !matches!(pending, PendingRequest::Health) {
            return Err(IpcError::InvalidClientState);
        }
        let ServerMessageV2::Health {
            protocol_version,
            connection_id: response_connection_id,
            encrypted_store,
            adapter_authentication,
            next_sequence,
            authentication,
        } = response
        else {
            return Self::reject_authenticated_response(
                response,
                &connection_id,
                expected_next_sequence,
                &session_keys,
            );
        };
        let body = serde_json::to_vec(&(encrypted_store, adapter_authentication))
            .map_err(|_| IpcError::InvalidServerMessage)?;
        if protocol_version != AGENT_IPC_PROTOCOL_VERSION_V2
            || response_connection_id != connection_id
            || encrypted_store != ComponentStatus::Ready
            || adapter_authentication != ComponentStatus::Ready
            || next_sequence != expected_next_sequence
            || verify_server_record_authentication_v2(
                &session_keys,
                &connection_id,
                next_sequence,
                b"health",
                &body,
                &authentication,
            )
            .is_err()
        {
            return Err(IpcError::InvalidServerMessage);
        }
        self.restore_authenticated(connection_id, next_sequence, requests_issued, session_keys);
        Ok(())
    }

    pub fn accept_evaluation(
        &mut self,
        response: ServerMessageV2,
    ) -> Result<EvaluationResponse, IpcError> {
        let (connection_id, expected_next_sequence, requests_issued, pending, session_keys) =
            self.take_pending()?;
        let PendingRequest::Evaluate { event_id } = pending else {
            return Err(IpcError::InvalidClientState);
        };
        let result = match response {
            ServerMessageV2::Evaluated {
                protocol_version,
                connection_id: response_connection_id,
                result,
                next_sequence,
                authentication,
            } => {
                result.validate()?;
                let body =
                    serde_json::to_vec(&result).map_err(|_| IpcError::InvalidServerMessage)?;
                if protocol_version != AGENT_IPC_PROTOCOL_VERSION_V2
                    || response_connection_id != connection_id
                    || result.event().event_id() != event_id
                    || next_sequence != expected_next_sequence
                    || verify_server_record_authentication_v2(
                        &session_keys,
                        &connection_id,
                        next_sequence,
                        b"evaluated",
                        &body,
                        &authentication,
                    )
                    .is_err()
                {
                    return Err(IpcError::InvalidServerMessage);
                }
                self.restore_authenticated(
                    connection_id,
                    next_sequence,
                    requests_issued,
                    session_keys,
                );
                EvaluationResponse::Recorded(result)
            }
            ServerMessageV2::DuplicateAccepted {
                protocol_version,
                connection_id: response_connection_id,
                result,
                next_sequence,
                authentication,
            } => {
                result.validate()?;
                let body =
                    serde_json::to_vec(&result).map_err(|_| IpcError::InvalidServerMessage)?;
                if protocol_version != AGENT_IPC_PROTOCOL_VERSION_V2
                    || response_connection_id != connection_id
                    || result.event().event_id() != event_id
                    || next_sequence != expected_next_sequence
                    || verify_server_record_authentication_v2(
                        &session_keys,
                        &connection_id,
                        next_sequence,
                        b"duplicate_accepted",
                        &body,
                        &authentication,
                    )
                    .is_err()
                {
                    return Err(IpcError::InvalidServerMessage);
                }
                self.restore_authenticated(
                    connection_id,
                    next_sequence,
                    requests_issued,
                    session_keys,
                );
                EvaluationResponse::DuplicateAccepted(result)
            }
            response => {
                return Self::reject_authenticated_response(
                    response,
                    &connection_id,
                    expected_next_sequence,
                    &session_keys,
                );
            }
        };
        Ok(result)
    }

    pub fn accept_history(&mut self, response: ServerMessageV2) -> Result<HistoryPage, IpcError> {
        let (connection_id, expected_next_sequence, requests_issued, pending, session_keys) =
            self.take_pending()?;
        let PendingRequest::History { limit } = pending else {
            return Err(IpcError::InvalidClientState);
        };
        let ServerMessageV2::History {
            protocol_version,
            connection_id: response_connection_id,
            page,
            next_sequence,
            authentication,
        } = response
        else {
            return Self::reject_authenticated_response(
                response,
                &connection_id,
                expected_next_sequence,
                &session_keys,
            );
        };
        page.validate()?;
        let body = serde_json::to_vec(&page).map_err(|_| IpcError::InvalidServerMessage)?;
        if protocol_version != AGENT_IPC_PROTOCOL_VERSION_V2
            || response_connection_id != connection_id
            || page.events().len() > usize::from(limit)
            || next_sequence != expected_next_sequence
            || verify_server_record_authentication_v2(
                &session_keys,
                &connection_id,
                next_sequence,
                b"history",
                &body,
                &authentication,
            )
            .is_err()
        {
            return Err(IpcError::InvalidServerMessage);
        }
        self.restore_authenticated(connection_id, next_sequence, requests_issued, session_keys);
        Ok(page)
    }

    fn begin_request(
        &mut self,
        capability: AgentCapability,
        pending_request: PendingRequest,
    ) -> Result<(String, u64), IpcError> {
        if !self.role.permits(capability) {
            return Err(IpcError::CapabilityDenied);
        }
        let AgentIpcV2ClientState::Authenticated {
            connection_id,
            next_sequence,
            requests_issued,
            pending,
            ..
        } = &mut self.state
        else {
            return self.close_with(IpcError::InvalidClientState);
        };
        if pending.is_some() {
            return self.close_with(IpcError::InvalidClientState);
        }
        if *requests_issued >= MAX_REQUESTS_PER_CONNECTION {
            return self.close_with(IpcError::RequestLimitReached);
        }
        let request = (connection_id.clone(), *next_sequence);
        *requests_issued += 1;
        *pending = Some(pending_request);
        Ok(request)
    }

    fn take_pending(
        &mut self,
    ) -> Result<(String, u64, u16, PendingRequest, SessionKeysV2), IpcError> {
        let previous = std::mem::replace(&mut self.state, AgentIpcV2ClientState::Closed);
        let AgentIpcV2ClientState::Authenticated {
            connection_id,
            next_sequence,
            requests_issued,
            pending: Some(pending),
            session_keys,
        } = previous
        else {
            return Err(IpcError::InvalidClientState);
        };
        let expected_next_sequence = next_sequence
            .checked_add(1)
            .ok_or(IpcError::InvalidServerMessage)?;
        Ok((
            connection_id,
            expected_next_sequence,
            requests_issued,
            pending,
            session_keys,
        ))
    }

    fn restore_authenticated(
        &mut self,
        connection_id: String,
        next_sequence: u64,
        requests_issued: u16,
        session_keys: SessionKeysV2,
    ) {
        self.state = AgentIpcV2ClientState::Authenticated {
            connection_id,
            next_sequence,
            requests_issued,
            pending: None,
            session_keys,
        };
    }

    fn reject_authenticated_response<T>(
        response: ServerMessageV2,
        expected_connection_id: &str,
        expected_next_sequence: u64,
        session_keys: &SessionKeysV2,
    ) -> Result<T, IpcError> {
        let ServerMessageV2::AuthenticatedError {
            protocol_version,
            connection_id,
            next_sequence,
            code,
            authentication,
        } = response
        else {
            return Err(IpcError::InvalidServerMessage);
        };
        let body = serde_json::to_vec(&code).map_err(|_| IpcError::InvalidServerMessage)?;
        if protocol_version != AGENT_IPC_PROTOCOL_VERSION_V2
            || connection_id != expected_connection_id
            || next_sequence != expected_next_sequence
            || verify_server_record_authentication_v2(
                session_keys,
                &connection_id,
                next_sequence,
                b"error",
                &body,
                &authentication,
            )
            .is_err()
        {
            return Err(IpcError::InvalidServerMessage);
        }
        Err(IpcError::ServerRejectedV2(code))
    }

    fn close_with<T>(&mut self, error: IpcError) -> Result<T, IpcError> {
        self.state = AgentIpcV2ClientState::Closed;
        Err(error)
    }
}

impl Drop for AgentIpcV2Client {
    fn drop(&mut self) {
        self.authentication_secret.zeroize();
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum EvaluationResponse {
    Recorded(EvaluationResult),
    DuplicateAccepted(EvaluationResult),
}

#[derive(Serialize)]
#[serde(tag = "type", rename_all = "snake_case")]
enum OutboundClientMessageV2<'a> {
    Hello {
        protocol_version: &'a str,
        adapter_id: &'a str,
        adapter_version: &'a str,
        client_nonce: &'a str,
    },
    Authenticate {
        protocol_version: &'a str,
        challenge_id: &'a str,
        proof: &'a str,
    },
    Health {
        protocol_version: &'a str,
        connection_id: &'a str,
        sequence: u64,
        authentication: &'a str,
    },
    Evaluate {
        protocol_version: &'a str,
        connection_id: &'a str,
        sequence: u64,
        sealed: OutboundSealedPromptInput<'a>,
    },
    History {
        protocol_version: &'a str,
        connection_id: &'a str,
        sequence: u64,
        limit: u16,
        authentication: &'a str,
    },
}

#[derive(Serialize)]
struct OutboundSealedPromptInput<'a> {
    nonce: &'a str,
    ciphertext: &'a str,
}

#[derive(Serialize)]
struct OutboundPromptInput<'a> {
    protocol_version: &'a str,
    event_id: &'a str,
    occurred_at_ms: u64,
    source: &'a SourceContext,
    session_ref: Option<&'a str>,
    prompt: &'a str,
}

impl<'a> From<&'a PromptInput> for OutboundPromptInput<'a> {
    fn from(input: &'a PromptInput) -> Self {
        Self {
            protocol_version: &input.protocol_version,
            event_id: &input.event_id,
            occurred_at_ms: input.occurred_at_ms,
            source: &input.source,
            session_ref: input.session_ref.as_deref(),
            prompt: &input.prompt,
        }
    }
}

fn encode_outbound(
    message: &OutboundClientMessageV2<'_>,
) -> Result<EncodedClientRequestV2, IpcError> {
    let body = Zeroizing::new(serde_json::to_vec(message).map_err(|_| IpcError::InvalidFrame)?);
    if body.is_empty() {
        return Err(IpcError::InvalidFrame);
    }
    if body.len() > MAX_FRAME_BYTES {
        return Err(IpcError::PayloadTooLarge);
    }
    Ok(EncodedClientRequestV2 { body })
}

#[cfg(test)]
mod tests {
    use std::io::Cursor;

    use measurably_contracts::{CoreRecordedAt, UnrecordedPromptEvaluatedV1};

    use super::*;

    const SECRET: [u8; AUTH_VALUE_BYTES] = [7; AUTH_VALUE_BYTES];
    const ADAPTER_ID: &str = "dev.measurably.codex-hook";
    const ADAPTER_VERSION: &str = SUPPORTED_ADAPTER_VERSION_V2;

    fn auth_value(byte: u8) -> String {
        URL_SAFE_NO_PAD.encode([byte; AUTH_VALUE_BYTES])
    }

    fn test_binding<'a>(
        challenge_id: &'a str,
        challenge: &'a str,
        client_nonce: &'a str,
    ) -> AuthenticationBinding<'a> {
        AuthenticationBinding {
            challenge_id,
            challenge,
            client_nonce,
            adapter_id: ADAPTER_ID,
            adapter_version: ADAPTER_VERSION,
        }
    }

    fn sealed_test_input(
        key: &SessionKeysV2,
        connection_id: &str,
        sequence: u64,
        nonce: [u8; AEAD_NONCE_BYTES],
    ) -> (SealedPromptInput, String) {
        let input = transient_input(
            "22222222-2222-4222-8222-222222222222",
            ADAPTER_ID,
            "private.prompt.relay-canary implement and verify",
        );
        let mut plaintext =
            Zeroizing::new(serde_json::to_vec(&OutboundPromptInput::from(&input.inner)).unwrap());
        seal_prompt_input_with_nonce_v2(
            &mut plaintext,
            &nonce,
            key,
            connection_id,
            sequence,
            AdapterRole::CodexHook,
            ADAPTER_ID,
            ADAPTER_VERSION,
        )
        .unwrap();
        let ciphertext = URL_SAFE_NO_PAD.encode(plaintext.as_slice());
        (
            SealedPromptInput {
                nonce: SensitiveString(URL_SAFE_NO_PAD.encode(nonce)),
                ciphertext: SensitiveString(ciphertext.clone()),
            },
            ciphertext,
        )
    }

    fn decode_request(request: EncodedClientRequestV2) -> ClientMessageV2 {
        let mut frame = Vec::new();
        write_encoded_client_request_v2(&mut frame, request).unwrap();
        read_client_message_v2(&mut Cursor::new(frame))
            .unwrap()
            .unwrap()
    }

    fn authenticated_client(adapter_id: &str) -> (AgentIpcV2Client, SessionKeysV2) {
        let mut client = AgentIpcV2Client::new(adapter_id, ADAPTER_VERSION, SECRET).unwrap();
        let ClientMessageV2::Hello { client_nonce, .. } =
            decode_request(client.begin_handshake().unwrap())
        else {
            panic!("expected hello")
        };
        let challenge_id = auth_value(1);
        let challenge = auth_value(2);
        let binding = AuthenticationBinding {
            challenge_id: &challenge_id,
            challenge: &challenge,
            client_nonce: &client_nonce,
            adapter_id,
            adapter_version: ADAPTER_VERSION,
        };
        let server_proof = create_server_authentication_proof_v2(&SECRET, &binding).unwrap();
        let server_keys = derive_session_encryption_key_v2(&SECRET, &binding).unwrap();
        let authentication = decode_request(
            client
                .accept_challenge(ServerMessageV2::Challenge {
                    protocol_version: AGENT_IPC_PROTOCOL_VERSION_V2.to_owned(),
                    challenge_id,
                    challenge,
                    server_proof,
                    expires_in_ms: CHALLENGE_TTL_MS,
                })
                .unwrap(),
        );
        assert!(matches!(
            authentication,
            ClientMessageV2::Authenticate { .. }
        ));

        let role = AdapterRole::from_adapter_id(adapter_id).unwrap();
        let connection_id = auth_value(4);
        let server_finished =
            create_server_finished_v2(&server_keys, &connection_id, role).unwrap();
        client
            .accept_authenticated(ServerMessageV2::Authenticated {
                protocol_version: AGENT_IPC_PROTOCOL_VERSION_V2.to_owned(),
                connection_id,
                role,
                capabilities: role.capabilities().to_vec(),
                max_frame_bytes: MAX_FRAME_BYTES,
                max_requests_per_connection: MAX_REQUESTS_PER_CONNECTION,
                max_history_items: MAX_HISTORY_ITEMS,
                next_sequence: 1,
                server_finished,
            })
            .unwrap();
        (client, server_keys)
    }

    #[test]
    fn session_kdf_and_aead_have_a_stable_known_vector() {
        let challenge_id = auth_value(1);
        let challenge = auth_value(2);
        let client_nonce = auth_value(3);
        let key = derive_session_encryption_key_v2(
            &SECRET,
            &test_binding(&challenge_id, &challenge, &client_nonce),
        )
        .unwrap();
        let connection_id = auth_value(4);
        let (_, ciphertext) = sealed_test_input(&key, &connection_id, 1, [5; AEAD_NONCE_BYTES]);
        assert_eq!(
            URL_SAFE_NO_PAD.encode(key.client_to_server.as_ref()),
            "iTJyUdQPqPg2rGHNKUc_tWALsYfvS_px1ymyJNV79yY"
        );
        assert_eq!(
            ciphertext,
            "roIT2lS4-k1c-jT4vsE0hWH5KX23FEqEreUshEjT6rVZx7cTCrYJUZoP8rhtiM4OY59VyzjQUvsM22uFavS5W_B4wTv_DL12OD56F89WioLxXgUSzwfCovKE7J2mMK354lgO9zby1S35pYU4PWJIBj0Eh_LRTwitardmdohp2gyz9P6Mu23qZiRTsDXGKXEX3nLjosTxODv5FFx_UMuyJ2sir8iYZJ8myZONz37p1fCrcDwfcz6FWovoI5B6DfX5Br6OMsbetU3JkdTL4lVHQP8GXIHHa_9IAUCPAYMbzX0-JYOIxh-vWIFmrITuuylTEJXMs6Il3w3rHvf-oE9JWvleWiKWQCKIEjWuFJqcACqvp8J7cqLl9L32WrHC8Kku6C3vx_m5Tv_v0gdcCA9f4e3Al3eYhC7KVwWZcRnHfeJXoIASvEHmRmpUlCvzU0pyWEr8TMNfPf492dOJUKSqL2dm45JxBLzXBQ8VmKc6mE9lCiD7I4f_LcwuFu9OfkmnGcK28TP8Oiiw318"
        );
    }

    #[test]
    fn sealed_evaluate_rejects_tamper_wrong_session_and_wrong_aad() {
        let challenge_id = auth_value(1);
        let challenge = auth_value(2);
        let client_nonce = auth_value(3);
        let keys = derive_session_encryption_key_v2(
            &SECRET,
            &test_binding(&challenge_id, &challenge, &client_nonce),
        )
        .unwrap();
        let connection_id = auth_value(4);

        let (sealed, _) = sealed_test_input(&keys, &connection_id, 1, [8; AEAD_NONCE_BYTES]);
        let opened = open_sealed_prompt_input_v2(
            sealed,
            &keys,
            &connection_id,
            1,
            AdapterRole::CodexHook,
            ADAPTER_ID,
            ADAPTER_VERSION,
        )
        .unwrap();
        opened.with_contract(|input| {
            assert_eq!(
                input.prompt,
                "private.prompt.relay-canary implement and verify"
            );
            assert_eq!(
                input.session_ref.as_deref(),
                Some("source-session-must-remain-transient")
            );
        });

        let (mut tampered, _) = sealed_test_input(&keys, &connection_id, 1, [8; AEAD_NONCE_BYTES]);
        let mut bytes = URL_SAFE_NO_PAD
            .decode(tampered.ciphertext.0.as_bytes())
            .unwrap();
        bytes[0] ^= 1;
        tampered.ciphertext.0 = URL_SAFE_NO_PAD.encode(bytes);
        assert!(matches!(
            open_sealed_prompt_input_v2(
                tampered,
                &keys,
                &connection_id,
                1,
                AdapterRole::CodexHook,
                ADAPTER_ID,
                ADAPTER_VERSION,
            ),
            Err(IpcError::InvalidAuthentication)
        ));

        let other_nonce = auth_value(9);
        let wrong_keys = derive_session_encryption_key_v2(
            &SECRET,
            &test_binding(&challenge_id, &challenge, &other_nonce),
        )
        .unwrap();
        let (wrong_session, _) = sealed_test_input(&keys, &connection_id, 1, [8; AEAD_NONCE_BYTES]);
        assert!(matches!(
            open_sealed_prompt_input_v2(
                wrong_session,
                &wrong_keys,
                &connection_id,
                1,
                AdapterRole::CodexHook,
                ADAPTER_ID,
                ADAPTER_VERSION,
            ),
            Err(IpcError::InvalidAuthentication)
        ));

        let (wrong_aad, _) = sealed_test_input(&keys, &connection_id, 1, [8; AEAD_NONCE_BYTES]);
        assert!(matches!(
            open_sealed_prompt_input_v2(
                wrong_aad,
                &keys,
                &connection_id,
                2,
                AdapterRole::CodexHook,
                ADAPTER_ID,
                ADAPTER_VERSION,
            ),
            Err(IpcError::InvalidAuthentication)
        ));
    }

    fn transient_input(event_id: &str, adapter_id: &str, prompt: &str) -> TransientPromptInput {
        let (family, surface, capture_method) =
            match AdapterRole::from_adapter_id(adapter_id).unwrap() {
                AdapterRole::BrowserHost => (
                    SourceFamily::Chatgpt,
                    SourceSurface::Browser,
                    CaptureMethod::BrowserExtension,
                ),
                AdapterRole::ClaudeHook => (
                    SourceFamily::Claude,
                    SourceSurface::Cli,
                    CaptureMethod::OfficialHook,
                ),
                AdapterRole::Cli => (
                    SourceFamily::Measurably,
                    SourceSurface::Cli,
                    CaptureMethod::CliExplicit,
                ),
                AdapterRole::CodexHook => (
                    SourceFamily::Codex,
                    SourceSurface::Cli,
                    CaptureMethod::OfficialHook,
                ),
                AdapterRole::Desktop => (
                    SourceFamily::Measurably,
                    SourceSurface::Desktop,
                    CaptureMethod::ExplicitEditor,
                ),
            };
        TransientPromptInput::new(
            event_id,
            1_700_000_000_000,
            family,
            surface,
            adapter_id,
            ADAPTER_VERSION,
            capture_method,
            Some("source-session-must-remain-transient".to_owned()),
            prompt,
        )
        .unwrap()
    }

    fn event(index: usize, long_rules: bool) -> PromptEvaluatedEventV1 {
        let event_id = format!("11111111-1111-4111-8111-{index:012x}");
        let fired_rule_ids = if long_rules {
            (0..64)
                .map(|rule| format!("rule.{rule:02}.{}", "a".repeat(110)))
                .collect::<Vec<_>>()
        } else {
            vec!["readiness.context.missing".to_owned()]
        };
        let value = serde_json::json!({
            "schema_version":"1.0","event_id":event_id,"event_type":"prompt_evaluated",
            "occurred_at":"2026-09-02T14:31:22.184Z",
            "session_ref":"AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
            "source":{"family":"codex","surface":"cli","adapter_id":ADAPTER_ID,
                "adapter_version":ADAPTER_VERSION,"capture_method":"official_hook","source_version_bucket":"1.0"},
            "context":{"task_profile":"build","task_class":"implementation","session_context":"current_prompt_only",
                "os_family":"linux","architecture":"x86_64"},
            "payload":{"length_bucket":"257_512","token_bucket":"65_128",
                "readiness":{"overall":78,"objective_clarity":86,"context_sufficiency":74,
                    "constraints_authority":82,"acceptance_verification":71,"output_expectation":75,
                    "iteration_leverage":80,"confidence":84},
                "engine_version":"2.0.0-alpha.1","rubric_version":"build-1.0.0",
                "policy_version":"observe-1.0.0","fired_rule_ids":fired_rule_ids,"model":null}
        });
        UnrecordedPromptEvaluatedV1::parse_json(value.to_string().as_bytes())
            .unwrap()
            .record(CoreRecordedAt::from_utc_millis("2026-09-02T14:31:22.207Z").unwrap())
            .unwrap()
    }

    fn evaluation_result(index: usize) -> EvaluationResult {
        EvaluationResult::new(
            event(index, false),
            CoachingResultV1::new(
                78,
                vec!["readiness.context.missing".to_owned()],
                vec!["improve.context_engineering".to_owned()],
            )
            .unwrap(),
        )
        .unwrap()
    }

    fn canonical_event(index: usize) -> PromptEvaluatedEventV1 {
        let event_id = format!("22222222-2222-4222-8222-{index:012x}");
        let value = serde_json::json!({
            "schema_version":"1.1","event_id":event_id,"event_type":"prompt_evaluated",
            "occurred_at":"2026-09-02T14:31:22.184Z","session_ref":null,
            "source":{"family":"codex","surface":"cli","adapter_id":CODEX_HOOK_ID,
                "adapter_version":ADAPTER_VERSION,"capture_method":"official_hook","source_version_bucket":"0.2"},
            "context":{"task_profile":"unknown","task_class":"unknown","session_context":"current_prompt_only",
                "os_family":"linux","architecture":"x86_64"},
            "payload":{"length_bucket":"33_64","token_bucket":"9_32",
                "canonical_aes":{"overall":78,"specificity":86,"context_engineering":74,
                    "task_decomposition":82,"iteration_quality":71,"token_efficiency":75,
                    "output_specification":80,"recommendation_template_id":"improve.iteration_quality"},
                "engine_version":"2.0.0-alpha.1","rubric_version":"build-1.0.0",
                "policy_version":"observe-1.0.0","fired_rule_ids":[],"model":null}
        });
        UnrecordedPromptEvaluatedV1::parse_json(value.to_string().as_bytes())
            .unwrap()
            .record(CoreRecordedAt::from_utc_millis("2026-09-02T14:31:22.207Z").unwrap())
            .unwrap()
    }

    #[test]
    fn canonical_evaluation_receipt_requires_the_exact_event_recommendation() {
        for recommendations in [
            vec!["improve.specificity".to_owned()],
            Vec::new(),
            vec![
                "improve.iteration_quality".to_owned(),
                "improve.output_specification".to_owned(),
            ],
        ] {
            let coaching = CoachingResultV1::new(78, Vec::new(), recommendations).unwrap();
            assert!(matches!(
                EvaluationResult::new(canonical_event(1), coaching),
                Err(IpcError::InvalidFrame)
            ));
        }

        assert!(
            EvaluationResult::new(
                canonical_event(1),
                CoachingResultV1::new(78, Vec::new(), vec!["improve.iteration_quality".to_owned()])
                    .unwrap()
            )
            .is_ok()
        );
    }

    #[test]
    fn v1_health_contract_remains_distinct_and_byte_compatible() {
        assert_eq!(crate::AGENT_IPC_PROTOCOL_VERSION, "agent-ipc.1");
        assert_eq!(AGENT_IPC_PROTOCOL_VERSION_V2, "agent-ipc.2");
        let message = crate::ClientMessage::Health {
            protocol_version: crate::AGENT_IPC_PROTOCOL_VERSION.to_owned(),
            connection_id: auth_value(4),
            sequence: 1,
        };
        assert_eq!(
            serde_json::to_string(&message).unwrap(),
            format!(
                "{{\"type\":\"health\",\"protocol_version\":\"agent-ipc.1\",\"connection_id\":\"{}\",\"sequence\":1}}",
                auth_value(4)
            )
        );
        assert!(
            serde_json::from_value::<crate::ClientMessage>(serde_json::json!({
                "type":"evaluate","protocol_version":"agent-ipc.2","connection_id":auth_value(4),
                "sequence":1,"input":{}
            }))
            .is_err()
        );
    }

    #[test]
    fn v2_authentication_is_domain_and_protocol_separated() {
        let challenge_id = auth_value(1);
        let challenge = auth_value(2);
        let client_nonce = auth_value(3);
        let binding = AuthenticationBinding {
            challenge_id: &challenge_id,
            challenge: &challenge,
            client_nonce: &client_nonce,
            adapter_id: ADAPTER_ID,
            adapter_version: ADAPTER_VERSION,
        };
        let v2_client = create_authentication_proof_v2(&SECRET, &binding).unwrap();
        let v2_server = create_server_authentication_proof_v2(&SECRET, &binding).unwrap();
        assert_ne!(v2_client, v2_server);
        assert_ne!(
            v2_client,
            crate::create_authentication_proof(&SECRET, &binding).unwrap()
        );
        assert!(crate::verify_authentication_proof(&SECRET, &binding, &v2_client).is_err());
        verify_authentication_proof_v2(&SECRET, &binding, &v2_client).unwrap();
        verify_server_authentication_proof_v2(&SECRET, &binding, &v2_server).unwrap();
    }

    #[test]
    fn role_capabilities_are_exact_and_client_rejects_escalation() {
        assert_eq!(SUPPORTED_ADAPTER_VERSION_V2, "0.2.0");
        assert!(matches!(
            AgentIpcV2Client::new(ADAPTER_ID, "0.1.0", SECRET),
            Err(IpcError::InvalidAdapterIdentity)
        ));

        for role in [
            AdapterRole::BrowserHost,
            AdapterRole::ClaudeHook,
            AdapterRole::Cli,
            AdapterRole::CodexHook,
        ] {
            assert_eq!(
                role.capabilities(),
                &[AgentCapability::Health, AgentCapability::Evaluate]
            );
        }
        assert_eq!(
            AdapterRole::Desktop.capabilities(),
            &[
                AgentCapability::Health,
                AgentCapability::Evaluate,
                AgentCapability::History
            ]
        );

        let (mut hook, _server_keys) = authenticated_client(ADAPTER_ID);
        assert!(matches!(
            hook.history_request(1),
            Err(IpcError::CapabilityDenied)
        ));
        assert_eq!(hook.phase(), AgentIpcV2ClientPhase::Authenticated);

        let mut client = AgentIpcV2Client::new(ADAPTER_ID, ADAPTER_VERSION, SECRET).unwrap();
        let ClientMessageV2::Hello { client_nonce, .. } =
            decode_request(client.begin_handshake().unwrap())
        else {
            panic!("expected hello")
        };
        let challenge_id = auth_value(1);
        let challenge = auth_value(2);
        let proof = create_server_authentication_proof_v2(
            &SECRET,
            &AuthenticationBinding {
                challenge_id: &challenge_id,
                challenge: &challenge,
                client_nonce: &client_nonce,
                adapter_id: ADAPTER_ID,
                adapter_version: ADAPTER_VERSION,
            },
        )
        .unwrap();
        decode_request(
            client
                .accept_challenge(ServerMessageV2::Challenge {
                    protocol_version: AGENT_IPC_PROTOCOL_VERSION_V2.to_owned(),
                    challenge_id,
                    challenge,
                    server_proof: proof,
                    expires_in_ms: CHALLENGE_TTL_MS,
                })
                .unwrap(),
        );
        assert_eq!(
            client.accept_authenticated(ServerMessageV2::Authenticated {
                protocol_version: AGENT_IPC_PROTOCOL_VERSION_V2.to_owned(),
                connection_id: auth_value(4),
                role: AdapterRole::Desktop,
                capabilities: AdapterRole::Desktop.capabilities().to_vec(),
                max_frame_bytes: MAX_FRAME_BYTES,
                max_requests_per_connection: MAX_REQUESTS_PER_CONNECTION,
                max_history_items: MAX_HISTORY_ITEMS,
                next_sequence: 1,
                server_finished: auth_value(9),
            }),
            Err(IpcError::UnsupportedContract)
        );
        assert_eq!(client.phase(), AgentIpcV2ClientPhase::Closed);
    }

    #[test]
    fn evaluate_is_explicitly_bounded_bound_to_adapter_and_single_flight() {
        let oversized = "x".repeat(measurably_contracts::MAX_PROMPT_BYTES + 1);
        assert!(matches!(
            TransientPromptInput::new(
                "22222222-2222-4222-8222-222222222222",
                1_700_000_000_000,
                SourceFamily::Codex,
                SourceSurface::Cli,
                ADAPTER_ID,
                ADAPTER_VERSION,
                CaptureMethod::OfficialHook,
                None,
                oversized,
            ),
            Err(IpcError::InvalidFrame)
        ));

        let (mut client, _server_keys) = authenticated_client(ADAPTER_ID);
        let input = transient_input(
            "22222222-2222-4222-8222-222222222222",
            ADAPTER_ID,
            "Implement the parser and verify tests pass",
        );
        let request = decode_request(client.evaluate_request(input).unwrap());
        let ClientMessageV2::Evaluate {
            protocol_version,
            sequence,
            sealed,
            ..
        } = request
        else {
            panic!("expected evaluate")
        };
        assert_eq!(protocol_version, AGENT_IPC_PROTOCOL_VERSION_V2);
        assert_eq!(sequence, 1);
        assert!(!sealed.nonce.0.is_empty());
        assert!(!sealed.ciphertext.0.is_empty());
        assert!(!sealed.ciphertext.0.contains("Implement the parser"));
        assert!(
            !sealed
                .ciphertext
                .0
                .contains("source-session-must-remain-transient")
        );
        assert_eq!(client.phase(), AgentIpcV2ClientPhase::AwaitingEvaluation);
        assert!(matches!(
            client.health_request(),
            Err(IpcError::InvalidClientState)
        ));
        assert_eq!(client.phase(), AgentIpcV2ClientPhase::Closed);

        let (mut client, _server_keys) = authenticated_client(ADAPTER_ID);
        let wrong_adapter = transient_input(
            "33333333-3333-4333-8333-333333333333",
            "dev.measurably.cli",
            "private prompt",
        );
        assert!(matches!(
            client.evaluate_request(wrong_adapter),
            Err(IpcError::InvalidAdapterIdentity)
        ));
        assert_eq!(client.phase(), AgentIpcV2ClientPhase::Authenticated);

        let wrong_source_tuple = TransientPromptInput::new(
            "44444444-4444-4444-8444-444444444444",
            1_700_000_000_000,
            SourceFamily::Claude,
            SourceSurface::Cli,
            ADAPTER_ID,
            ADAPTER_VERSION,
            CaptureMethod::OfficialHook,
            None,
            "private prompt",
        )
        .unwrap();
        assert!(matches!(
            client.evaluate_request(wrong_source_tuple),
            Err(IpcError::InvalidAdapterIdentity)
        ));
        assert_eq!(client.phase(), AgentIpcV2ClientPhase::Authenticated);
    }

    #[test]
    fn evaluate_and_history_enforce_response_identity_sequence_and_bounds() {
        let (mut client, server_keys) = authenticated_client(ADAPTER_ID);
        client
            .evaluate_request(transient_input(
                "11111111-1111-4111-8111-000000000001",
                ADAPTER_ID,
                "Review this change",
            ))
            .unwrap();
        assert_eq!(
            client
                .accept_evaluation(
                    ServerMessageV2::authenticated_evaluated(
                        &server_keys,
                        &auth_value(4),
                        2,
                        evaluation_result(1),
                    )
                    .unwrap(),
                )
                .unwrap(),
            EvaluationResponse::Recorded(evaluation_result(1))
        );

        let (mut desktop, desktop_server_keys) = authenticated_client(DESKTOP_ID);
        let ClientMessageV2::History {
            limit, sequence, ..
        } = decode_request(desktop.history_request(2).unwrap())
        else {
            panic!("expected history")
        };
        assert_eq!((limit, sequence), (2, 1));
        let page = desktop
            .accept_history(
                ServerMessageV2::authenticated_history(
                    &desktop_server_keys,
                    &auth_value(4),
                    2,
                    HistoryPage::new(vec![event(1, false), event(2, false)]).unwrap(),
                )
                .unwrap(),
            )
            .unwrap();
        assert_eq!(page.events().len(), 2);
        assert_eq!(desktop.phase(), AgentIpcV2ClientPhase::Authenticated);

        assert!(
            HistoryPage::new(
                (0..=usize::from(MAX_HISTORY_ITEMS))
                    .map(|i| event(i + 1, false))
                    .collect()
            )
            .is_err()
        );
        assert!(matches!(
            HistoryPage::new((1..=7).map(|i| event(i, true)).collect()),
            Err(IpcError::PayloadTooLarge)
        ));
        assert!(HistoryPage::new(vec![event(1, false), event(1, false)]).is_err());
        assert!(matches!(
            desktop.history_request(0),
            Err(IpcError::InvalidFrame)
        ));
        assert!(matches!(
            desktop.history_request(MAX_HISTORY_ITEMS + 1),
            Err(IpcError::InvalidFrame)
        ));
    }

    #[test]
    fn mixed_requests_preserve_sequence_replay_and_connection_caps() {
        let (mut client, server_keys) = authenticated_client(DESKTOP_ID);
        for sequence in 1..=u64::from(MAX_REQUESTS_PER_CONNECTION) {
            let ClientMessageV2::Health {
                connection_id,
                sequence: supplied_sequence,
                ..
            } = decode_request(client.health_request().unwrap())
            else {
                panic!("expected health")
            };
            assert_eq!(connection_id, auth_value(4));
            assert_eq!(supplied_sequence, sequence);
            client
                .accept_health(
                    ServerMessageV2::authenticated_health(
                        &server_keys,
                        &auth_value(4),
                        sequence + 1,
                    )
                    .unwrap(),
                )
                .unwrap();
        }
        assert!(matches!(
            client.health_request(),
            Err(IpcError::RequestLimitReached)
        ));
        assert_eq!(client.phase(), AgentIpcV2ClientPhase::Closed);

        let (mut replay_client, replay_server_keys) = authenticated_client(ADAPTER_ID);
        replay_client.health_request().unwrap();
        assert_eq!(
            replay_client.accept_health(
                ServerMessageV2::authenticated_health(&replay_server_keys, &auth_value(4), 1,)
                    .unwrap()
            ),
            Err(IpcError::InvalidServerMessage)
        );
        assert_eq!(replay_client.phase(), AgentIpcV2ClientPhase::Closed);
    }

    #[test]
    fn unknown_fields_and_error_bodies_are_rejected() {
        let body = format!(
            r#"{{"type":"evaluate","protocol_version":"agent-ipc.2","connection_id":"{}","sequence":1,"input":{{"protocol_version":"phase0.transient.1","event_id":"22222222-2222-4222-8222-222222222222","occurred_at_ms":1700000000000,"source":{{"family":"codex","surface":"cli","adapter_id":"{}","adapter_version":"1.0.0","capture_method":"official_hook"}},"session_ref":null,"prompt":"private","completion":"must not exist"}}}}"#,
            auth_value(4),
            ADAPTER_ID
        );
        let mut frame = Vec::new();
        write_frame(&mut frame, body.as_bytes()).unwrap();
        assert!(matches!(
            read_client_message_v2(&mut Cursor::new(frame)),
            Err(IpcError::InvalidFrame)
        ));

        let mut encoded_error = Vec::new();
        write_server_message_v2(
            &mut encoded_error,
            &ServerMessageV2::Error {
                code: ErrorCodeV2::InvalidRequest,
            },
        )
        .unwrap();
        let body = read_frame(&mut Cursor::new(encoded_error))
            .unwrap()
            .unwrap();
        assert_eq!(
            body,
            br#"{"type":"error","code":"invalid_request"}"#.to_vec()
        );

        let injected = br#"{"type":"error","code":"invalid_request","message":"private"}"#;
        let mut frame = Vec::new();
        write_frame(&mut frame, injected).unwrap();
        assert!(matches!(
            read_server_message_v2(&mut Cursor::new(frame)),
            Err(IpcError::InvalidFrame)
        ));
    }
}
