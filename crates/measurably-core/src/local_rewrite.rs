//! Privacy-first runtime boundary for local prompt rewriting.
//!
//! This defines provider-neutral contracts only. The host owns the trusted
//! registry; a backend cannot author its own capabilities or provenance.

use std::{
    io::Read,
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
    },
    time::{Duration, Instant},
};

use base64::{Engine as _, engine::general_purpose::URL_SAFE_NO_PAD};
use serde::Deserialize;
use thiserror::Error;
use zeroize::{Zeroize, Zeroizing};

use crate::{
    LocalModelCapabilities, LocalModelJobKind, LocalModelTier, ModelInputPolicy,
    ModelNetworkBoundary,
};

pub const PROMPT_REWRITE_SCHEMA_VERSION: &str = "prompt-rewrite.1";
pub const MAX_PROMPT_REWRITE_INPUT_BYTES: usize = measurably_contracts::MAX_PROMPT_BYTES;
pub const MAX_PROMPT_REWRITE_OUTPUT_BYTES: usize = measurably_contracts::MAX_PROMPT_BYTES;
pub const MAX_PROMPT_REWRITE_RESPONSE_BYTES: usize = MAX_PROMPT_REWRITE_OUTPUT_BYTES + 1_024;
pub const MAX_PROMPT_REWRITE_DEADLINE: Duration = Duration::from_secs(120);

const MAX_REGISTRY_ID_BYTES: usize = 128;
const MAX_REGISTRY_ENTRIES: usize = 32;
const MAX_REGISTERED_JOB_KINDS: usize = 16;
const MAX_REGISTERED_INPUT_POLICIES: usize = 8;
const SHA256_HEX_BYTES: usize = 64;
const OPAQUE_TOKEN_BYTES: usize = 32;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PromptRewriteAction {
    Enhance,
    Polish,
    Formalize,
    Shorten,
    Structure,
}

impl PromptRewriteAction {
    pub const ALL: [Self; 5] = [
        Self::Enhance,
        Self::Polish,
        Self::Formalize,
        Self::Shorten,
        Self::Structure,
    ];

    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Enhance => "enhance",
            Self::Polish => "polish",
            Self::Formalize => "formalize",
            Self::Shorten => "shorten",
            Self::Structure => "structure",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PromptRewriteSelection<'a> {
    PinnedOnly(&'a str),
    AutoLocal,
}

/// Owned transient input. It has no `Debug`, `Clone`, or serialization and is
/// wiped on every drop path.
///
/// ```compile_fail
/// use measurably_core::PromptRewriteRequest;
/// fn requires_debug<T: std::fmt::Debug>() {}
/// requires_debug::<PromptRewriteRequest>();
/// ```
///
/// ```compile_fail
/// use measurably_core::PromptRewriteRequest;
/// fn requires_clone<T: Clone>() {}
/// requires_clone::<PromptRewriteRequest>();
/// ```
///
/// ```compile_fail
/// use measurably_core::PromptRewriteRequest;
/// fn requires_serialize<T: serde::Serialize>() {}
/// requires_serialize::<PromptRewriteRequest>();
/// ```
pub struct PromptRewriteRequest {
    action: PromptRewriteAction,
    prompt: String,
}

impl PromptRewriteRequest {
    pub fn new(action: PromptRewriteAction, prompt: String) -> Result<Self, PromptRewriteError> {
        let mut prompt = prompt;
        let input_bytes = prompt.len();
        if prompt.trim().is_empty() {
            prompt.zeroize();
            return Err(PromptRewriteError::EmptyInput);
        }
        if input_bytes > MAX_PROMPT_REWRITE_INPUT_BYTES {
            prompt.zeroize();
            return Err(PromptRewriteError::InputTooLarge {
                actual_bytes: input_bytes,
                maximum_bytes: MAX_PROMPT_REWRITE_INPUT_BYTES,
            });
        }
        if contains_unsafe_control(&prompt) {
            prompt.zeroize();
            return Err(PromptRewriteError::UnsafeText);
        }
        Ok(Self { action, prompt })
    }

    pub const fn action(&self) -> PromptRewriteAction {
        self.action
    }

    pub fn input_bytes(&self) -> usize {
        self.prompt.len()
    }
}

impl Drop for PromptRewriteRequest {
    fn drop(&mut self) {
        self.prompt.zeroize();
    }
}

#[derive(Clone, Default)]
pub struct PromptRewriteCancellation(Arc<AtomicBool>);

impl PromptRewriteCancellation {
    pub fn cancel(&self) {
        self.0.store(true, Ordering::Release);
    }

    pub fn is_cancelled(&self) -> bool {
        self.0.load(Ordering::Acquire)
    }
}

pub struct PromptRewriteDeadline(Instant);

impl PromptRewriteDeadline {
    pub fn from_now(budget: Duration) -> Result<Self, PromptRewriteError> {
        if budget.is_zero() || budget > MAX_PROMPT_REWRITE_DEADLINE {
            return Err(PromptRewriteError::InvalidDeadline);
        }
        Ok(Self(
            Instant::now()
                .checked_add(budget)
                .ok_or(PromptRewriteError::InvalidDeadline)?,
        ))
    }

    pub fn is_elapsed(&self) -> bool {
        Instant::now() >= self.0
    }

    pub fn remaining(&self) -> Duration {
        self.0.saturating_duration_since(Instant::now())
    }
}

/// Host-declared, non-content model identity. Backends never supply it on a
/// response path.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LocalRewriteProvenance {
    backend_id: String,
    tier: LocalModelTier,
    network_boundary: ModelNetworkBoundary,
    runtime: String,
    model_id: String,
    model_revision: String,
    model_sha256: String,
    prompt_template_version: String,
    output_schema_version: String,
}

impl LocalRewriteProvenance {
    #[allow(clippy::too_many_arguments)]
    pub fn new(
        backend_id: String,
        tier: LocalModelTier,
        network_boundary: ModelNetworkBoundary,
        runtime: String,
        model_id: String,
        model_revision: String,
        model_sha256: String,
        prompt_template_version: String,
        output_schema_version: String,
    ) -> Result<Self, PromptRewriteError> {
        for value in [
            backend_id.as_str(),
            runtime.as_str(),
            model_id.as_str(),
            model_revision.as_str(),
            prompt_template_version.as_str(),
            output_schema_version.as_str(),
        ] {
            if !is_safe_registry_id(value) {
                return Err(PromptRewriteError::InvalidRegistry);
            }
        }
        if model_sha256.len() != SHA256_HEX_BYTES
            || !model_sha256
                .bytes()
                .all(|byte| byte.is_ascii_hexdigit() && !byte.is_ascii_uppercase())
        {
            return Err(PromptRewriteError::InvalidRegistry);
        }
        if output_schema_version != PROMPT_REWRITE_SCHEMA_VERSION {
            return Err(PromptRewriteError::UnsupportedSchema);
        }
        Ok(Self {
            backend_id,
            tier,
            network_boundary,
            runtime,
            model_id,
            model_revision,
            model_sha256,
            prompt_template_version,
            output_schema_version,
        })
    }

    pub fn backend_id(&self) -> &str {
        &self.backend_id
    }
    pub const fn tier(&self) -> LocalModelTier {
        self.tier
    }
    pub const fn network_boundary(&self) -> ModelNetworkBoundary {
        self.network_boundary
    }
    pub fn runtime(&self) -> &str {
        &self.runtime
    }
    pub fn model_id(&self) -> &str {
        &self.model_id
    }
    pub fn model_revision(&self) -> &str {
        &self.model_revision
    }
    pub fn model_sha256(&self) -> &str {
        &self.model_sha256
    }
    pub fn prompt_template_version(&self) -> &str {
        &self.prompt_template_version
    }
    pub fn output_schema_version(&self) -> &str {
        &self.output_schema_version
    }
}

/// One allowlisted host-manifest entry. The host builds this before loading a
/// backend; runtime-reported trust, locality, and provenance are ignored.
pub struct LocalRewriteRegistryEntry {
    capabilities: LocalModelCapabilities,
    provenance: LocalRewriteProvenance,
    backend: Arc<dyn LocalPromptRewriteBackend>,
}

impl LocalRewriteRegistryEntry {
    pub fn new(
        capabilities: LocalModelCapabilities,
        provenance: LocalRewriteProvenance,
        backend: Arc<dyn LocalPromptRewriteBackend>,
    ) -> Result<Self, PromptRewriteError> {
        if !is_safe_registry_id(&capabilities.backend_id)
            || capabilities.backend_id != provenance.backend_id
            || capabilities.tier != provenance.tier
            || capabilities.network_boundary != provenance.network_boundary
            || capabilities.tier == LocalModelTier::Rules
            || !capabilities.structured_output
            || capabilities.max_context_bytes == 0
            || capabilities.supported_jobs.is_empty()
            || capabilities.supported_jobs.len() > MAX_REGISTERED_JOB_KINDS
            || capabilities.supported_input_policies.is_empty()
            || capabilities.supported_input_policies.len() > MAX_REGISTERED_INPUT_POLICIES
            || !capabilities
                .supported_jobs
                .contains(&LocalModelJobKind::PromptRewrite)
            || !capabilities
                .supported_input_policies
                .contains(&ModelInputPolicy::CurrentPromptOnly)
            || !declares_local_boundary(&capabilities)
        {
            return Err(PromptRewriteError::InvalidRegistry);
        }
        Ok(Self {
            capabilities,
            provenance,
            backend,
        })
    }
}

/// Host-owned allowlist with no deserialization entry point.
pub struct LocalRewriteRegistry {
    entries: Vec<LocalRewriteRegistryEntry>,
}

impl LocalRewriteRegistry {
    pub fn new(entries: Vec<LocalRewriteRegistryEntry>) -> Result<Self, PromptRewriteError> {
        if entries.is_empty() || entries.len() > MAX_REGISTRY_ENTRIES {
            return Err(PromptRewriteError::InvalidRegistry);
        }
        for (index, entry) in entries.iter().enumerate() {
            if entries[..index]
                .iter()
                .any(|prior| prior.capabilities.backend_id == entry.capabilities.backend_id)
            {
                return Err(PromptRewriteError::InvalidRegistry);
            }
        }
        Ok(Self { entries })
    }
}

/// Capability minted only by the host registry selector. It has no public
/// constructor, `Debug`, `Clone`, or serialization implementation.
///
/// ```compile_fail
/// use measurably_core::SelectedRewriteBackend;
/// fn requires_clone<T: Clone>() {}
/// requires_clone::<SelectedRewriteBackend<'static>>();
/// ```
pub struct SelectedRewriteBackend<'registry> {
    entry: &'registry LocalRewriteRegistryEntry,
    selection_token: [u8; OPAQUE_TOKEN_BYTES],
}

impl SelectedRewriteBackend<'_> {
    pub fn backend_id(&self) -> &str {
        &self.entry.capabilities.backend_id
    }
    pub const fn provenance(&self) -> &LocalRewriteProvenance {
        &self.entry.provenance
    }
}

impl Drop for SelectedRewriteBackend<'_> {
    fn drop(&mut self) {
        self.selection_token.zeroize();
    }
}

pub fn select_prompt_rewrite_model<'registry>(
    registry: &'registry LocalRewriteRegistry,
    input_bytes: usize,
    allowed_tiers: &[LocalModelTier],
    selection: PromptRewriteSelection<'_>,
) -> Result<SelectedRewriteBackend<'registry>, PromptRewriteError> {
    if input_bytes == 0 || input_bytes > MAX_PROMPT_REWRITE_INPUT_BYTES {
        return Err(PromptRewriteError::BackendUnavailable);
    }
    let eligible = |entry: &&LocalRewriteRegistryEntry| {
        let capabilities = &entry.capabilities;
        capabilities.enabled
            && capabilities.trusted
            && capabilities.healthy
            && capabilities.max_context_bytes >= input_bytes
            && allowed_tiers.contains(&capabilities.tier)
    };
    let entry = match selection {
        PromptRewriteSelection::PinnedOnly(backend_id) => registry
            .entries
            .iter()
            .filter(eligible)
            .find(|entry| entry.capabilities.backend_id == backend_id),
        PromptRewriteSelection::AutoLocal => {
            registry
                .entries
                .iter()
                .filter(eligible)
                .max_by(|left, right| {
                    left.capabilities
                        .local_priority
                        .cmp(&right.capabilities.local_priority)
                        .then_with(|| {
                            right
                                .capabilities
                                .backend_id
                                .cmp(&left.capabilities.backend_id)
                        })
                })
        }
    }
    .ok_or(PromptRewriteError::BackendUnavailable)?;

    let mut selection_token = [0_u8; OPAQUE_TOKEN_BYTES];
    getrandom::fill(&mut selection_token).map_err(|_| PromptRewriteError::RandomnessUnavailable)?;
    Ok(SelectedRewriteBackend {
        entry,
        selection_token,
    })
}

/// Borrowed invocation available only during one backend call. It has no
/// formatting, cloning, or serialization implementation.
pub struct PromptRewriteInvocation<'a> {
    invocation_id: &'a str,
    action: PromptRewriteAction,
    prompt: &'a str,
    deadline: &'a PromptRewriteDeadline,
    cancellation: &'a PromptRewriteCancellation,
}

impl PromptRewriteInvocation<'_> {
    pub fn invocation_id(&self) -> &str {
        self.invocation_id
    }
    pub const fn action(&self) -> PromptRewriteAction {
        self.action
    }
    pub fn prompt(&self) -> &str {
        self.prompt
    }
    pub const fn deadline(&self) -> &PromptRewriteDeadline {
        self.deadline
    }
    pub const fn cancellation(&self) -> &PromptRewriteCancellation {
        self.cancellation
    }
}

/// Host-owned, zeroizing response sink. Backends can only return response bytes
/// through its bounded writes or bounded transport reader. It deliberately has
/// no public constructor, `Debug`, `Clone`, or serialization implementation.
///
/// ```compile_fail
/// use measurably_core::PromptRewriteResponseWriter;
/// fn requires_debug<T: std::fmt::Debug>() {}
/// requires_debug::<PromptRewriteResponseWriter>();
/// ```
///
/// ```compile_fail
/// use measurably_core::PromptRewriteResponseWriter;
/// fn requires_clone<T: Clone>() {}
/// requires_clone::<PromptRewriteResponseWriter>();
/// ```
///
/// ```compile_fail
/// use measurably_core::PromptRewriteResponseWriter;
/// fn requires_serialize<T: serde::Serialize>() {}
/// requires_serialize::<PromptRewriteResponseWriter>();
/// ```
///
/// ```compile_fail
/// use measurably_core::PromptRewriteResponseWriter;
/// let _ = PromptRewriteResponseWriter::new();
/// ```
pub struct PromptRewriteResponseWriter {
    body: Zeroizing<Vec<u8>>,
    failure: Option<ResponseIngressFailure>,
}

impl PromptRewriteResponseWriter {
    fn new() -> Self {
        Self {
            body: Zeroizing::new(Vec::with_capacity(MAX_PROMPT_REWRITE_RESPONSE_BYTES)),
            failure: None,
        }
    }

    /// Appends a response fragment without ever growing the host buffer beyond
    /// the protocol limit. Once a write fails, the sink remains poisoned even
    /// if a backend ignores the returned error.
    pub fn write_bytes(&mut self, bytes: &[u8]) -> Result<(), PromptRewriteError> {
        if let Some(failure) = self.failure {
            return Err(failure.into_error());
        }
        let actual_bytes = self.body.len().saturating_add(bytes.len());
        if actual_bytes > MAX_PROMPT_REWRITE_RESPONSE_BYTES {
            self.body.zeroize();
            self.body.clear();
            let failure = ResponseIngressFailure::TooLarge { actual_bytes };
            self.failure = Some(failure);
            return Err(failure.into_error());
        }
        self.body.extend_from_slice(bytes);
        Ok(())
    }

    /// Copies a transport into the host-owned sink with a fixed stack buffer.
    /// It reads at most one byte beyond the remaining limit and never asks the
    /// transport to allocate an owned response.
    pub fn read_from(&mut self, reader: &mut impl Read) -> Result<(), PromptRewriteError> {
        if let Some(failure) = self.failure {
            return Err(failure.into_error());
        }
        let mut chunk = Zeroizing::new([0_u8; 1_024]);
        loop {
            let read_limit =
                (MAX_PROMPT_REWRITE_RESPONSE_BYTES - self.body.len() + 1).min(chunk.len());
            let count = match reader.read(&mut chunk[..read_limit]) {
                Ok(0) => return Ok(()),
                Ok(count) if count <= read_limit => count,
                Ok(_) => {
                    self.body.zeroize();
                    self.body.clear();
                    self.failure = Some(ResponseIngressFailure::ReadFailed);
                    return Err(PromptRewriteError::ResponseReadFailed);
                }
                Err(_) => {
                    self.body.zeroize();
                    self.body.clear();
                    self.failure = Some(ResponseIngressFailure::ReadFailed);
                    return Err(PromptRewriteError::ResponseReadFailed);
                }
            };
            self.write_bytes(&chunk[..count])?;
            chunk[..count].zeroize();
        }
    }

    fn finish(self) -> Result<Zeroizing<Vec<u8>>, PromptRewriteError> {
        if let Some(failure) = self.failure {
            Err(failure.into_error())
        } else {
            Ok(self.body)
        }
    }
}

#[derive(Clone, Copy)]
enum ResponseIngressFailure {
    TooLarge { actual_bytes: usize },
    ReadFailed,
}

impl ResponseIngressFailure {
    const fn into_error(self) -> PromptRewriteError {
        match self {
            Self::TooLarge { actual_bytes } => PromptRewriteError::OutputTooLarge {
                actual_bytes,
                maximum_bytes: MAX_PROMPT_REWRITE_RESPONSE_BYTES,
            },
            Self::ReadFailed => PromptRewriteError::ResponseReadFailed,
        }
    }
}

pub trait LocalPromptRewriteBackend: Send + Sync {
    fn rewrite(
        &self,
        invocation: PromptRewriteInvocation<'_>,
        response: &mut PromptRewriteResponseWriter,
    ) -> Result<(), PromptRewriteError>;
}

/// Validated transient result. It has no `Debug`, `Clone`, or serialization and
/// the rewritten text is wiped on drop.
///
/// ```compile_fail
/// use measurably_core::PromptRewriteResult;
/// fn requires_debug<T: std::fmt::Debug>() {}
/// requires_debug::<PromptRewriteResult>();
/// ```
///
/// ```compile_fail
/// use measurably_core::PromptRewriteResult;
/// fn requires_clone<T: Clone>() {}
/// requires_clone::<PromptRewriteResult>();
/// ```
///
/// ```compile_fail
/// use measurably_core::PromptRewriteResult;
/// fn requires_serialize<T: serde::Serialize>() {}
/// requires_serialize::<PromptRewriteResult>();
/// ```
pub struct PromptRewriteResult {
    action: PromptRewriteAction,
    rewritten_prompt: Zeroizing<String>,
    provenance: LocalRewriteProvenance,
}

impl PromptRewriteResult {
    pub const fn action(&self) -> PromptRewriteAction {
        self.action
    }
    pub fn rewritten_prompt(&self) -> &str {
        &self.rewritten_prompt
    }
    pub const fn provenance(&self) -> &LocalRewriteProvenance {
        &self.provenance
    }
}

#[derive(Debug, Error, PartialEq, Eq)]
pub enum PromptRewriteError {
    #[error("rewrite input is empty")]
    EmptyInput,
    #[error("rewrite input exceeds the byte limit")]
    InputTooLarge {
        actual_bytes: usize,
        maximum_bytes: usize,
    },
    #[error("rewrite text contains unsafe control characters")]
    UnsafeText,
    #[error("rewrite deadline is outside the supported range")]
    InvalidDeadline,
    #[error("rewrite was cancelled")]
    Cancelled,
    #[error("rewrite deadline elapsed")]
    DeadlineExceeded,
    #[error("operating-system randomness is unavailable")]
    RandomnessUnavailable,
    #[error("local rewrite registry is invalid")]
    InvalidRegistry,
    #[error("local rewrite backend is unavailable")]
    BackendUnavailable,
    #[error("local rewrite backend failed")]
    BackendFailure,
    #[error("rewrite response could not be read")]
    ResponseReadFailed,
    #[error("rewrite response exceeds the byte limit")]
    OutputTooLarge {
        actual_bytes: usize,
        maximum_bytes: usize,
    },
    #[error("rewrite response schema is unsupported")]
    UnsupportedSchema,
    #[error("rewrite response violates the schema")]
    InvalidSchema,
    #[error("rewrite response is stale, replayed, or mismatched")]
    ResponseBindingMismatch,
    #[error("rewrite output is empty")]
    EmptyOutput,
}

pub fn execute_local_prompt_rewrite(
    selected: &SelectedRewriteBackend<'_>,
    request: PromptRewriteRequest,
    deadline: &PromptRewriteDeadline,
    cancellation: &PromptRewriteCancellation,
) -> Result<PromptRewriteResult, PromptRewriteError> {
    check_interruption(deadline, cancellation)?;
    if selected.entry.capabilities.max_context_bytes < request.input_bytes()
        || !selected.entry.capabilities.enabled
        || !selected.entry.capabilities.trusted
        || !selected.entry.capabilities.healthy
    {
        return Err(PromptRewriteError::BackendUnavailable);
    }

    let invocation_id = new_invocation_id()?;
    let mut response = PromptRewriteResponseWriter::new();
    let rewrite = selected.entry.backend.rewrite(
        PromptRewriteInvocation {
            invocation_id: &invocation_id,
            action: request.action,
            prompt: &request.prompt,
            deadline,
            cancellation,
        },
        &mut response,
    );
    check_interruption(deadline, cancellation)?;
    rewrite?;
    let raw = response.finish()?;
    let envelope = parse_response(&raw)?;
    if envelope.schema_version.as_str() != PROMPT_REWRITE_SCHEMA_VERSION {
        return Err(PromptRewriteError::UnsupportedSchema);
    }
    if envelope.invocation_id.as_str() != invocation_id.as_str()
        || envelope.action.as_str() != request.action.as_str()
    {
        return Err(PromptRewriteError::ResponseBindingMismatch);
    }
    let rewritten_prompt = envelope.rewritten_prompt;
    let output_bytes = rewritten_prompt.len();
    if rewritten_prompt.trim().is_empty() {
        return Err(PromptRewriteError::EmptyOutput);
    }
    if output_bytes > MAX_PROMPT_REWRITE_OUTPUT_BYTES {
        return Err(PromptRewriteError::OutputTooLarge {
            actual_bytes: output_bytes,
            maximum_bytes: MAX_PROMPT_REWRITE_OUTPUT_BYTES,
        });
    }
    if contains_unsafe_control(&rewritten_prompt) {
        return Err(PromptRewriteError::UnsafeText);
    }
    check_interruption(deadline, cancellation)?;
    Ok(PromptRewriteResult {
        action: request.action,
        rewritten_prompt,
        provenance: selected.entry.provenance.clone(),
    })
}

struct ParsedResponse {
    schema_version: Zeroizing<String>,
    invocation_id: Zeroizing<String>,
    action: Zeroizing<String>,
    rewritten_prompt: Zeroizing<String>,
}

fn parse_response(body: &[u8]) -> Result<ParsedResponse, PromptRewriteError> {
    let mut cursor = JsonCursor::new(body);
    cursor.expect_byte(b'{')?;
    let mut schema_version = None;
    let mut invocation_id = None;
    let mut action = None;
    let mut rewritten_prompt = None;
    cursor.skip_whitespace();
    if cursor.consume_byte(b'}') {
        return Err(PromptRewriteError::InvalidSchema);
    }
    loop {
        let key = cursor.parse_string()?;
        cursor.expect_byte(b':')?;
        match key.as_str() {
            "schema_version" if schema_version.is_none() => {
                schema_version = Some(cursor.parse_string()?)
            }
            "invocation_id" if invocation_id.is_none() => {
                invocation_id = Some(cursor.parse_string()?)
            }
            "action" if action.is_none() => action = Some(cursor.parse_string()?),
            "rewritten_prompt" if rewritten_prompt.is_none() => {
                rewritten_prompt = Some(cursor.parse_string()?)
            }
            _ => return Err(PromptRewriteError::InvalidSchema),
        }
        cursor.skip_whitespace();
        if cursor.consume_byte(b'}') {
            break;
        }
        cursor.expect_byte(b',')?;
    }
    cursor.skip_whitespace();
    if !cursor.is_finished() {
        return Err(PromptRewriteError::InvalidSchema);
    }
    Ok(ParsedResponse {
        schema_version: schema_version.ok_or(PromptRewriteError::InvalidSchema)?,
        invocation_id: invocation_id.ok_or(PromptRewriteError::InvalidSchema)?,
        action: action.ok_or(PromptRewriteError::InvalidSchema)?,
        rewritten_prompt: rewritten_prompt.ok_or(PromptRewriteError::InvalidSchema)?,
    })
}

/// Closed decoder that writes escaped values directly into a preallocated
/// zeroizing owner. No decoded text enters a general JSON scratch allocation.
struct JsonCursor<'a> {
    body: &'a [u8],
    offset: usize,
}

impl<'a> JsonCursor<'a> {
    const fn new(body: &'a [u8]) -> Self {
        Self { body, offset: 0 }
    }
    fn is_finished(&self) -> bool {
        self.offset == self.body.len()
    }
    fn skip_whitespace(&mut self) {
        while self
            .body
            .get(self.offset)
            .is_some_and(|byte| matches!(byte, b' ' | b'\n' | b'\r' | b'\t'))
        {
            self.offset += 1;
        }
    }
    fn consume_byte(&mut self, expected: u8) -> bool {
        self.skip_whitespace();
        if self.body.get(self.offset) == Some(&expected) {
            self.offset += 1;
            true
        } else {
            false
        }
    }
    fn expect_byte(&mut self, expected: u8) -> Result<(), PromptRewriteError> {
        if self.consume_byte(expected) {
            Ok(())
        } else {
            Err(PromptRewriteError::InvalidSchema)
        }
    }
    fn parse_string(&mut self) -> Result<Zeroizing<String>, PromptRewriteError> {
        self.skip_whitespace();
        if self.body.get(self.offset) != Some(&b'"') {
            return Err(PromptRewriteError::InvalidSchema);
        }
        self.offset += 1;
        let mut decoded = Zeroizing::new(String::with_capacity(
            self.body.len().saturating_sub(self.offset),
        ));
        loop {
            let byte = *self
                .body
                .get(self.offset)
                .ok_or(PromptRewriteError::InvalidSchema)?;
            match byte {
                b'"' => {
                    self.offset += 1;
                    return Ok(decoded);
                }
                b'\\' => {
                    self.offset += 1;
                    self.decode_escape(&mut decoded)?;
                }
                0x00..=0x1f => return Err(PromptRewriteError::InvalidSchema),
                0x20..=0x7f => {
                    decoded.push(char::from(byte));
                    self.offset += 1;
                }
                _ => {
                    let remaining = std::str::from_utf8(&self.body[self.offset..])
                        .map_err(|_| PromptRewriteError::InvalidSchema)?;
                    let character = remaining
                        .chars()
                        .next()
                        .ok_or(PromptRewriteError::InvalidSchema)?;
                    decoded.push(character);
                    self.offset += character.len_utf8();
                }
            }
        }
    }
    fn decode_escape(&mut self, decoded: &mut Zeroizing<String>) -> Result<(), PromptRewriteError> {
        let escaped = *self
            .body
            .get(self.offset)
            .ok_or(PromptRewriteError::InvalidSchema)?;
        self.offset += 1;
        match escaped {
            b'"' => decoded.push('"'),
            b'\\' => decoded.push('\\'),
            b'/' => decoded.push('/'),
            b'b' => decoded.push('\u{0008}'),
            b'f' => decoded.push('\u{000c}'),
            b'n' => decoded.push('\n'),
            b'r' => decoded.push('\r'),
            b't' => decoded.push('\t'),
            b'u' => {
                let first = self.decode_hex_quad()?;
                let scalar = if (0xd800..=0xdbff).contains(&first) {
                    if self.body.get(self.offset..self.offset + 2) != Some(br"\u") {
                        return Err(PromptRewriteError::InvalidSchema);
                    }
                    self.offset += 2;
                    let second = self.decode_hex_quad()?;
                    if !(0xdc00..=0xdfff).contains(&second) {
                        return Err(PromptRewriteError::InvalidSchema);
                    }
                    0x1_0000 + ((u32::from(first) - 0xd800) << 10) + (u32::from(second) - 0xdc00)
                } else if (0xdc00..=0xdfff).contains(&first) {
                    return Err(PromptRewriteError::InvalidSchema);
                } else {
                    u32::from(first)
                };
                decoded.push(char::from_u32(scalar).ok_or(PromptRewriteError::InvalidSchema)?);
            }
            _ => return Err(PromptRewriteError::InvalidSchema),
        }
        Ok(())
    }
    fn decode_hex_quad(&mut self) -> Result<u16, PromptRewriteError> {
        let bytes = self
            .body
            .get(self.offset..self.offset + 4)
            .ok_or(PromptRewriteError::InvalidSchema)?;
        let mut value = 0_u16;
        for byte in bytes {
            value = value
                .checked_mul(16)
                .and_then(|value| hex_value(*byte).map(|digit| value + u16::from(digit)))
                .ok_or(PromptRewriteError::InvalidSchema)?;
        }
        self.offset += 4;
        Ok(value)
    }
}

fn hex_value(byte: u8) -> Option<u8> {
    match byte {
        b'0'..=b'9' => Some(byte - b'0'),
        b'a'..=b'f' => Some(byte - b'a' + 10),
        b'A'..=b'F' => Some(byte - b'A' + 10),
        _ => None,
    }
}

fn check_interruption(
    deadline: &PromptRewriteDeadline,
    cancellation: &PromptRewriteCancellation,
) -> Result<(), PromptRewriteError> {
    if cancellation.is_cancelled() {
        return Err(PromptRewriteError::Cancelled);
    }
    if deadline.is_elapsed() {
        return Err(PromptRewriteError::DeadlineExceeded);
    }
    Ok(())
}

fn new_invocation_id() -> Result<Zeroizing<String>, PromptRewriteError> {
    let mut bytes = [0_u8; OPAQUE_TOKEN_BYTES];
    getrandom::fill(&mut bytes).map_err(|_| PromptRewriteError::RandomnessUnavailable)?;
    let encoded = Zeroizing::new(URL_SAFE_NO_PAD.encode(bytes));
    bytes.zeroize();
    Ok(encoded)
}

fn declares_local_boundary(capabilities: &LocalModelCapabilities) -> bool {
    match capabilities.tier {
        LocalModelTier::ExternalLocal => {
            capabilities.network_boundary == ModelNetworkBoundary::LoopbackOnly
        }
        LocalModelTier::Rules => false,
        _ => {
            capabilities.network_boundary == ModelNetworkBoundary::Offline
                && capabilities.runs_without_network
        }
    }
}

fn is_safe_registry_id(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= MAX_REGISTRY_ID_BYTES
        && value.bytes().all(|byte| {
            byte.is_ascii_alphanumeric() || matches!(byte, b'.' | b'-' | b'_' | b'/' | b':')
        })
}

fn contains_unsafe_control(value: &str) -> bool {
    value.chars().any(|character| {
        (character.is_control() && !matches!(character, '\n'|'\r'|'\t'))
            || matches!(character, '\u{061c}'|'\u{200e}'|'\u{200f}'|'\u{202a}'..='\u{202e}'|'\u{2066}'..='\u{2069}')
    })
}

#[cfg(test)]
mod tests {
    use std::{
        io::{self, Read},
        sync::atomic::AtomicUsize,
        time::Duration,
    };

    use serde::Deserialize;
    use serde_json::json;

    use super::*;

    const MODEL_SHA256: &str = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

    #[derive(Clone, Copy)]
    enum Scenario {
        Success,
        Escaped,
        WrongAction,
        WrongInvocation,
        UnknownField,
        MalformedEscape,
        UnsafeControl,
        UnsupportedSchema,
        Oversized,
        CancelThenFail,
    }

    struct FixtureBackend {
        output: String,
        scenario: Scenario,
        calls: Option<Arc<AtomicUsize>>,
    }

    impl LocalPromptRewriteBackend for FixtureBackend {
        fn rewrite(
            &self,
            invocation: PromptRewriteInvocation<'_>,
            response: &mut PromptRewriteResponseWriter,
        ) -> Result<(), PromptRewriteError> {
            if let Some(calls) = &self.calls {
                calls.fetch_add(1, Ordering::Relaxed);
            }
            if matches!(self.scenario, Scenario::CancelThenFail) {
                invocation.cancellation().cancel();
                return Err(PromptRewriteError::BackendFailure);
            }
            if matches!(self.scenario, Scenario::Oversized) {
                let chunk = [b'x'; 256];
                for _ in 0..(MAX_PROMPT_REWRITE_RESPONSE_BYTES / chunk.len()) {
                    response.write_bytes(&chunk)?;
                }
                response.write_bytes(&chunk[..MAX_PROMPT_REWRITE_RESPONSE_BYTES % chunk.len()])?;
                return response.write_bytes(b"x");
            }
            let body = match self.scenario {
                Scenario::Success => serde_json::to_vec(&json!({
                    "schema_version": PROMPT_REWRITE_SCHEMA_VERSION,
                    "invocation_id": invocation.invocation_id(),
                    "action": invocation.action().as_str(),
                    "rewritten_prompt": self.output,
                }))
                .unwrap(),
                Scenario::Escaped => format!(
                    "{{\"schema_version\":\"prompt-rewrite.1\",\"invocation_id\":\"{}\",\"action\":\"{}\",\"rewritten_prompt\":\"Line\\u0020one\\nLine \\ud83d\\ude80\"}}",
                    invocation.invocation_id(),
                    invocation.action().as_str()
                )
                .into_bytes(),
                Scenario::WrongAction => response_bytes(
                    invocation.invocation_id(),
                    "formalize",
                    PROMPT_REWRITE_SCHEMA_VERSION,
                    &self.output,
                ),
                Scenario::WrongInvocation => response_bytes(
                    "stale-invocation",
                    invocation.action().as_str(),
                    PROMPT_REWRITE_SCHEMA_VERSION,
                    &self.output,
                ),
                Scenario::UnknownField => format!(
                    "{{\"schema_version\":\"prompt-rewrite.1\",\"invocation_id\":\"{}\",\"action\":\"{}\",\"rewritten_prompt\":\"safe\",\"echo\":{}}}",
                    invocation.invocation_id(),
                    invocation.action().as_str(),
                    serde_json::to_string(invocation.prompt()).unwrap()
                )
                .into_bytes(),
                Scenario::MalformedEscape => format!(
                    "{{\"schema_version\":\"prompt-rewrite.1\",\"invocation_id\":\"{}\",\"action\":\"{}\",\"rewritten_prompt\":\"private-canary-\\ud800\"}}",
                    invocation.invocation_id(),
                    invocation.action().as_str()
                )
                .into_bytes(),
                Scenario::UnsafeControl => format!(
                    "{{\"schema_version\":\"prompt-rewrite.1\",\"invocation_id\":\"{}\",\"action\":\"{}\",\"rewritten_prompt\":\"safe\\u001b[31munsafe\"}}",
                    invocation.invocation_id(),
                    invocation.action().as_str()
                )
                .into_bytes(),
                Scenario::UnsupportedSchema => response_bytes(
                    invocation.invocation_id(),
                    invocation.action().as_str(),
                    "prompt-rewrite.0",
                    &self.output,
                ),
                Scenario::Oversized => unreachable!(),
                Scenario::CancelThenFail => unreachable!(),
            };
            response.write_bytes(&body)
        }
    }

    fn response_bytes(id: &str, action: &str, schema: &str, output: &str) -> Vec<u8> {
        serde_json::to_vec(&json!({
            "schema_version": schema,
            "invocation_id": id,
            "action": action,
            "rewritten_prompt": output,
        }))
        .unwrap()
    }

    fn provenance(id: &str) -> LocalRewriteProvenance {
        LocalRewriteProvenance::new(
            id.to_owned(),
            LocalModelTier::Embedded,
            ModelNetworkBoundary::Offline,
            "llama.cpp".to_owned(),
            "fixture-model".to_owned(),
            "fixture-revision".to_owned(),
            MODEL_SHA256.to_owned(),
            "rewrite-template.1".to_owned(),
            PROMPT_REWRITE_SCHEMA_VERSION.to_owned(),
        )
        .unwrap()
    }

    fn capabilities(id: &str) -> LocalModelCapabilities {
        LocalModelCapabilities {
            backend_id: id.to_owned(),
            tier: LocalModelTier::Embedded,
            supported_jobs: vec![LocalModelJobKind::PromptRewrite],
            supported_input_policies: vec![ModelInputPolicy::CurrentPromptOnly],
            structured_output: true,
            max_context_bytes: MAX_PROMPT_REWRITE_INPUT_BYTES,
            runs_without_network: true,
            network_boundary: ModelNetworkBoundary::Offline,
            enabled: true,
            trusted: true,
            healthy: true,
            local_priority: 1,
        }
    }

    fn registry(id: &str, backend: Arc<dyn LocalPromptRewriteBackend>) -> LocalRewriteRegistry {
        LocalRewriteRegistry::new(vec![
            LocalRewriteRegistryEntry::new(capabilities(id), provenance(id), backend).unwrap(),
        ])
        .unwrap()
    }

    fn backend(output: impl Into<String>, scenario: Scenario) -> FixtureBackend {
        FixtureBackend {
            output: output.into(),
            scenario,
            calls: None,
        }
    }

    fn execute(
        backend: FixtureBackend,
        action: PromptRewriteAction,
        input: &str,
    ) -> Result<PromptRewriteResult, PromptRewriteError> {
        let registry = registry("fixture-local", Arc::new(backend));
        let selected = select_prompt_rewrite_model(
            &registry,
            input.len(),
            &[LocalModelTier::Embedded],
            PromptRewriteSelection::PinnedOnly("fixture-local"),
        )?;
        let request = PromptRewriteRequest::new(action, input.to_owned())?;
        let deadline = PromptRewriteDeadline::from_now(Duration::from_secs(2))?;
        execute_local_prompt_rewrite(
            &selected,
            request,
            &deadline,
            &PromptRewriteCancellation::default(),
        )
    }

    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase", deny_unknown_fields)]
    struct ContractFixture {
        schema_version: String,
        cases: Vec<FixtureCase>,
    }

    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase", deny_unknown_fields)]
    struct FixtureCase {
        action: PromptRewriteAction,
        input: String,
        expected_output: String,
    }

    #[test]
    fn fixture_covers_all_actions_and_uses_registry_provenance() {
        let fixture: ContractFixture = serde_json::from_str(include_str!(
            "../../../fixtures/everywhere/local-rewrite-contract-v1.json"
        ))
        .unwrap();
        assert_eq!(fixture.schema_version, "local-rewrite-fixture.1");
        let mut covered = Vec::new();
        for case in fixture.cases {
            let result = execute(
                backend(&case.expected_output, Scenario::Success),
                case.action,
                &case.input,
            )
            .unwrap();
            assert_eq!(result.action(), case.action);
            assert_eq!(result.rewritten_prompt(), case.expected_output);
            assert_eq!(result.provenance(), &provenance("fixture-local"));
            covered.push(case.action);
        }
        assert_eq!(covered.len(), PromptRewriteAction::ALL.len());
        for action in PromptRewriteAction::ALL {
            assert!(covered.contains(&action));
        }
    }

    #[test]
    fn escaped_success_and_failure_paths_are_closed_and_content_free() {
        let result = execute(
            backend("", Scenario::Escaped),
            PromptRewriteAction::Polish,
            "input",
        )
        .unwrap();
        assert_eq!(result.rewritten_prompt(), "Line one\nLine 🚀");

        let error = execute(
            backend("", Scenario::MalformedEscape),
            PromptRewriteAction::Polish,
            "private-input-canary",
        )
        .err()
        .unwrap();
        assert_eq!(error, PromptRewriteError::InvalidSchema);
        assert!(!error.to_string().contains("canary"));
    }

    #[test]
    fn response_is_bound_to_fresh_invocation_and_action() {
        for scenario in [Scenario::WrongInvocation, Scenario::WrongAction] {
            assert!(matches!(
                execute(
                    backend("safe", scenario),
                    PromptRewriteAction::Enhance,
                    "input"
                ),
                Err(PromptRewriteError::ResponseBindingMismatch)
            ));
        }
    }

    #[test]
    fn parser_rejects_unknown_duplicate_missing_invalid_utf8_and_trailing_data() {
        assert!(matches!(
            execute(
                backend("safe", Scenario::UnknownField),
                PromptRewriteAction::Enhance,
                "private-input-canary"
            ),
            Err(PromptRewriteError::InvalidSchema)
        ));
        assert!(matches!(
            execute(
                backend("safe", Scenario::UnsupportedSchema),
                PromptRewriteAction::Enhance,
                "input"
            ),
            Err(PromptRewriteError::UnsupportedSchema)
        ));
        assert!(matches!(
            execute(
                backend("  ", Scenario::Success),
                PromptRewriteAction::Enhance,
                "input"
            ),
            Err(PromptRewriteError::EmptyOutput)
        ));
        assert_eq!(
            parse_response(br#"{"schema_version":"prompt-rewrite.1",}"#).err(),
            Some(PromptRewriteError::InvalidSchema)
        );
        assert_eq!(
            parse_response(
                br#"{"schema_version":"prompt-rewrite.1","schema_version":"prompt-rewrite.1","invocation_id":"id","action":"enhance","rewritten_prompt":"safe"}"#
            )
            .err(),
            Some(PromptRewriteError::InvalidSchema)
        );
        assert_eq!(
            parse_response(
                br#"{"schema_version":"prompt-rewrite.1","invocation_id":"id","action":"enhance"}"#
            )
            .err(),
            Some(PromptRewriteError::InvalidSchema)
        );
        assert_eq!(
            parse_response(
                b"{\"schema_version\":\"prompt-rewrite.1\",\"invocation_id\":\"id\",\"action\":\"enhance\",\"rewritten_prompt\":\"\xff\"}"
            )
            .err(),
            Some(PromptRewriteError::InvalidSchema)
        );
        assert_eq!(
            parse_response(
                br#"{"schema_version":"prompt-rewrite.1","invocation_id":"id","action":"enhance","rewritten_prompt":"safe"} trailing"#
            )
            .err(),
            Some(PromptRewriteError::InvalidSchema)
        );
    }

    #[test]
    fn response_writer_accepts_exact_limit_and_poisoned_overflow_cannot_be_ignored() {
        let mut exact = PromptRewriteResponseWriter::new();
        let chunk = [b'x'; 256];
        for _ in 0..(MAX_PROMPT_REWRITE_RESPONSE_BYTES / chunk.len()) {
            exact.write_bytes(&chunk).unwrap();
        }
        exact
            .write_bytes(&chunk[..MAX_PROMPT_REWRITE_RESPONSE_BYTES % chunk.len()])
            .unwrap();
        assert_eq!(
            exact.finish().unwrap().len(),
            MAX_PROMPT_REWRITE_RESPONSE_BYTES
        );

        let mut exact_reader = CountingReader {
            remaining: MAX_PROMPT_REWRITE_RESPONSE_BYTES,
            bytes_read: 0,
        };
        let mut exact_transport = PromptRewriteResponseWriter::new();
        exact_transport.read_from(&mut exact_reader).unwrap();
        assert_eq!(exact_reader.bytes_read, MAX_PROMPT_REWRITE_RESPONSE_BYTES);
        assert_eq!(
            exact_transport.finish().unwrap().len(),
            MAX_PROMPT_REWRITE_RESPONSE_BYTES
        );

        assert!(matches!(
            execute(
                backend("safe", Scenario::Oversized),
                PromptRewriteAction::Enhance,
                "input"
            ),
            Err(PromptRewriteError::OutputTooLarge { .. })
        ));

        let mut reader = CountingReader {
            remaining: MAX_PROMPT_REWRITE_RESPONSE_BYTES + 5_000,
            bytes_read: 0,
        };
        let mut response = PromptRewriteResponseWriter::new();
        assert!(matches!(
            response.read_from(&mut reader),
            Err(PromptRewriteError::OutputTooLarge { .. })
        ));
        assert_eq!(reader.bytes_read, MAX_PROMPT_REWRITE_RESPONSE_BYTES + 1);
        assert!(matches!(
            response.write_bytes(b"ignored"),
            Err(PromptRewriteError::OutputTooLarge { .. })
        ));
        assert!(matches!(
            response.finish(),
            Err(PromptRewriteError::OutputTooLarge { .. })
        ));
    }

    struct FailingReader {
        sent_prefix: bool,
    }

    impl Read for FailingReader {
        fn read(&mut self, buffer: &mut [u8]) -> io::Result<usize> {
            if self.sent_prefix {
                return Err(io::Error::other("synthetic transport failure"));
            }
            self.sent_prefix = true;
            let prefix = b"private-response-prefix";
            buffer[..prefix.len()].copy_from_slice(prefix);
            Ok(prefix.len())
        }
    }

    struct CountingReader {
        remaining: usize,
        bytes_read: usize,
    }

    impl Read for CountingReader {
        fn read(&mut self, buffer: &mut [u8]) -> io::Result<usize> {
            let count = self.remaining.min(buffer.len());
            buffer[..count].fill(b'x');
            self.remaining -= count;
            self.bytes_read += count;
            Ok(count)
        }
    }

    #[test]
    fn response_writer_fails_closed_and_stays_poisoned_after_read_error() {
        let mut response = PromptRewriteResponseWriter::new();
        assert_eq!(
            response
                .read_from(&mut FailingReader { sent_prefix: false })
                .err(),
            Some(PromptRewriteError::ResponseReadFailed)
        );
        assert_eq!(
            response.write_bytes(b"safe").err(),
            Some(PromptRewriteError::ResponseReadFailed)
        );
        assert_eq!(
            response.finish().err(),
            Some(PromptRewriteError::ResponseReadFailed)
        );
    }

    #[test]
    fn registry_is_authoritative_and_selected_backend_instance_cannot_be_substituted() {
        let mut mismatched = capabilities("other-local");
        mismatched.backend_id = "other-local".to_owned();
        assert!(matches!(
            LocalRewriteRegistryEntry::new(
                mismatched,
                provenance("fixture-local"),
                Arc::new(backend("safe", Scenario::Success)),
            ),
            Err(PromptRewriteError::InvalidRegistry)
        ));

        let registered_calls = Arc::new(AtomicUsize::new(0));
        let impostor_calls = Arc::new(AtomicUsize::new(0));
        let registered = FixtureBackend {
            output: "registered-output".to_owned(),
            scenario: Scenario::Success,
            calls: Some(Arc::clone(&registered_calls)),
        };
        let _same_id_impostor = FixtureBackend {
            output: "impostor-output".to_owned(),
            scenario: Scenario::Success,
            calls: Some(Arc::clone(&impostor_calls)),
        };
        let registry = registry("fixture-local", Arc::new(registered));
        let selected = select_prompt_rewrite_model(
            &registry,
            5,
            &[LocalModelTier::Embedded],
            PromptRewriteSelection::PinnedOnly("fixture-local"),
        )
        .unwrap();
        let request =
            PromptRewriteRequest::new(PromptRewriteAction::Enhance, "input".to_owned()).unwrap();
        let deadline = PromptRewriteDeadline::from_now(Duration::from_secs(2)).unwrap();
        let result = execute_local_prompt_rewrite(
            &selected,
            request,
            &deadline,
            &PromptRewriteCancellation::default(),
        )
        .unwrap();
        assert_eq!(result.rewritten_prompt(), "registered-output");
        assert_eq!(registered_calls.load(Ordering::Relaxed), 1);
        assert_eq!(impostor_calls.load(Ordering::Relaxed), 0);
    }

    #[test]
    fn missing_pin_never_falls_back_but_auto_local_selects() {
        let registry = registry(
            "fixture-local",
            Arc::new(backend("safe", Scenario::Success)),
        );
        let allowed = [LocalModelTier::Embedded];
        assert!(matches!(
            select_prompt_rewrite_model(
                &registry,
                128,
                &allowed,
                PromptRewriteSelection::PinnedOnly("missing-local")
            ),
            Err(PromptRewriteError::BackendUnavailable)
        ));
        assert_eq!(
            select_prompt_rewrite_model(
                &registry,
                128,
                &allowed,
                PromptRewriteSelection::AutoLocal
            )
            .unwrap()
            .backend_id(),
            "fixture-local"
        );
    }

    #[test]
    fn rejects_sink_unsafe_input_and_output_controls() {
        let mut rejected_controls = vec![
            '\u{0000}', '\u{001b}', '\u{001f}', '\u{007f}', '\u{0080}', '\u{009f}', '\u{061c}',
            '\u{200e}', '\u{200f}',
        ];
        rejected_controls.extend('\u{202a}'..='\u{202e}');
        rejected_controls.extend('\u{2066}'..='\u{2069}');
        for control in rejected_controls {
            let unsafe_text = format!("safe{control}unsafe");
            assert!(matches!(
                PromptRewriteRequest::new(PromptRewriteAction::Enhance, unsafe_text),
                Err(PromptRewriteError::UnsafeText)
            ));
        }
        assert!(matches!(
            execute(
                backend("", Scenario::UnsafeControl),
                PromptRewriteAction::Enhance,
                "input"
            ),
            Err(PromptRewriteError::UnsafeText)
        ));
        PromptRewriteRequest::new(
            PromptRewriteAction::Structure,
            "allowed\tformat\nline two\rline three".to_owned(),
        )
        .unwrap();
    }

    #[test]
    fn rejects_empty_oversized_input_and_unbounded_provenance() {
        assert!(matches!(
            PromptRewriteRequest::new(PromptRewriteAction::Enhance, " \n".to_owned()),
            Err(PromptRewriteError::EmptyInput)
        ));
        assert!(matches!(
            PromptRewriteRequest::new(
                PromptRewriteAction::Enhance,
                "x".repeat(MAX_PROMPT_REWRITE_INPUT_BYTES + 1)
            ),
            Err(PromptRewriteError::InputTooLarge { .. })
        ));
        assert!(matches!(
            LocalRewriteProvenance::new(
                "fixture-local".to_owned(),
                LocalModelTier::Embedded,
                ModelNetworkBoundary::Offline,
                "llama.cpp".to_owned(),
                "model with spaces and prompt text".to_owned(),
                "revision".to_owned(),
                MODEL_SHA256.to_owned(),
                "template.1".to_owned(),
                PROMPT_REWRITE_SCHEMA_VERSION.to_owned(),
            ),
            Err(PromptRewriteError::InvalidRegistry)
        ));
    }

    #[test]
    fn interruption_is_checked_before_and_after_backend_call() {
        let registry = registry(
            "fixture-local",
            Arc::new(backend("safe", Scenario::Success)),
        );
        let selected = select_prompt_rewrite_model(
            &registry,
            5,
            &[LocalModelTier::Embedded],
            PromptRewriteSelection::PinnedOnly("fixture-local"),
        )
        .unwrap();
        let request =
            PromptRewriteRequest::new(PromptRewriteAction::Polish, "input".to_owned()).unwrap();
        let deadline = PromptRewriteDeadline::from_now(Duration::from_secs(2)).unwrap();
        let cancellation = PromptRewriteCancellation::default();
        cancellation.cancel();
        assert!(matches!(
            execute_local_prompt_rewrite(&selected, request, &deadline, &cancellation),
            Err(PromptRewriteError::Cancelled)
        ));
        assert!(matches!(
            execute(
                backend("", Scenario::CancelThenFail),
                PromptRewriteAction::Shorten,
                "input"
            ),
            Err(PromptRewriteError::Cancelled)
        ));
    }

    #[test]
    fn deadline_and_errors_are_bounded_and_content_free() {
        assert!(matches!(
            PromptRewriteDeadline::from_now(Duration::ZERO),
            Err(PromptRewriteError::InvalidDeadline)
        ));
        assert!(matches!(
            PromptRewriteDeadline::from_now(MAX_PROMPT_REWRITE_DEADLINE + Duration::from_millis(1)),
            Err(PromptRewriteError::InvalidDeadline)
        ));
        let canary = "private-canary-value";
        let error = PromptRewriteRequest::new(
            PromptRewriteAction::Enhance,
            format!("{canary}{}", "x".repeat(MAX_PROMPT_REWRITE_INPUT_BYTES)),
        )
        .err()
        .unwrap();
        assert!(!error.to_string().contains(canary));
    }
}
