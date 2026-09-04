//! Versioned, content-minimizing contracts shared by Measurably clients.

use serde::{Deserialize, Serialize};
use thiserror::Error;
use zeroize::Zeroize;

/// Private development transport used only to exercise transient local
/// processing. It is not the content-free, persistable v1 event contract
/// represented by [`PromptEvaluatedEventV1`] below.
pub const TRANSIENT_PROTOCOL_VERSION: &str = "phase0.transient.1";
pub const NATIVE_AUTH_PROTOCOL_VERSION: &str = "native-auth.1";
pub const MAX_PROMPT_BYTES: usize = 10_000;
pub const MAX_IDENTIFIER_BYTES: usize = 128;
pub const MAX_ADAPTER_VERSION_BYTES: usize = 64;
pub const NATIVE_NONCE_BYTES: usize = 32;
pub const MAX_NATIVE_AUTH_VALUE_BYTES: usize = 128;

/// First-party Chromium extension origins are exact values such as
/// `chrome-extension://abcdefghijklmnopabcdefghijklmnop/`. Native-host
/// configuration must contain the complete value; wildcard origins are invalid.
pub fn validate_chromium_extension_origin(origin: &str) -> Result<(), ContractError> {
    const PREFIX: &str = "chrome-extension://";
    let Some(extension_id) = origin
        .strip_prefix(PREFIX)
        .and_then(|value| value.strip_suffix('/'))
    else {
        return Err(ContractError::InvalidExtensionOrigin);
    };
    if extension_id.len() != 32 || !extension_id.bytes().all(|byte| matches!(byte, b'a'..=b'p')) {
        return Err(ContractError::InvalidExtensionOrigin);
    }
    Ok(())
}

pub fn validate_adapter_identity(
    adapter_id: &str,
    adapter_version: &str,
) -> Result<(), ContractError> {
    validate_identifier("adapter_id", adapter_id)?;
    if adapter_version.is_empty()
        || adapter_version.len() > MAX_ADAPTER_VERSION_BYTES
        || !adapter_version
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'.' | b'-' | b'+'))
    {
        return Err(ContractError::InvalidIdentifier("adapter_version"));
    }
    Ok(())
}

#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "snake_case", deny_unknown_fields)]
pub enum NativeClientMessage {
    Hello {
        protocol_version: String,
        extension_origin: String,
        adapter_id: String,
        adapter_version: String,
        client_nonce: String,
    },
    Authenticate {
        protocol_version: String,
        challenge_id: String,
        proof: String,
    },
    Submit {
        protocol_version: String,
        connection_id: String,
        sequence: u64,
        input: PromptInput,
    },
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum NativeHostMessage {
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
        max_message_bytes: usize,
        next_sequence: u64,
    },
    /// Legacy Phase 0 response. Persistent-core forwarders must use
    /// [`Self::Recorded`] instead.
    Accepted {
        event: Box<DerivedInteraction>,
    },
    /// Legacy Phase 0 duplicate response without replayable coaching.
    Duplicate,
    /// Canonical persistent-core result. Only content-free coaching metadata is
    /// returned across the browser boundary; this is not the legacy transient
    /// [`DerivedInteraction`] shape.
    Recorded {
        event_id: String,
        coaching: CoachingResultV1,
    },
    DuplicateAccepted {
        event_id: String,
        coaching: CoachingResultV1,
    },
    Error {
        code: NativeHostErrorCode,
    },
}

#[derive(Debug, Clone, Copy, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum NativeHostErrorCode {
    InvalidFrame,
    PayloadTooLarge,
    UnsupportedContract,
    UnauthenticatedAdapter,
    HandshakeFailed,
    ChallengeExpired,
    ReplayDetected,
    InvalidEvent,
    IdempotencyConflict,
    CoreUnavailable,
    UnsupportedPlatform,
}

/// Transient prompt input. Deliberately implements `Deserialize` but not `Serialize`
/// so application code cannot accidentally include prompt content in logs or durable events.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PromptInput {
    pub protocol_version: String,
    pub event_id: String,
    pub occurred_at_ms: u64,
    pub source: SourceContext,
    pub session_ref: Option<String>,
    pub prompt: String,
}

impl PromptInput {
    pub fn validate(&self) -> Result<(), ContractError> {
        if self.protocol_version != TRANSIENT_PROTOCOL_VERSION {
            return Err(ContractError::UnsupportedProtocol);
        }
        validate_uuid("event_id", &self.event_id)?;
        if self.occurred_at_ms == 0 {
            return Err(ContractError::MissingTimestamp);
        }
        if self.prompt.trim().is_empty() {
            return Err(ContractError::EmptyPrompt);
        }
        if self.prompt.len() > MAX_PROMPT_BYTES {
            return Err(ContractError::PromptTooLarge {
                actual: self.prompt.len(),
                maximum: MAX_PROMPT_BYTES,
            });
        }
        self.source.validate()?;
        if let Some(session_ref) = &self.session_ref {
            validate_identifier("session_ref", session_ref)?;
        }
        Ok(())
    }

    fn clear_sensitive_fields(&mut self) {
        self.prompt.zeroize();
        if let Some(session_ref) = &mut self.session_ref {
            session_ref.zeroize();
        }
    }
}

impl Drop for PromptInput {
    fn drop(&mut self) {
        self.clear_sensitive_fields();
    }
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct SourceContext {
    pub family: SourceFamily,
    pub surface: SourceSurface,
    pub adapter_id: String,
    pub adapter_version: String,
    pub capture_method: CaptureMethod,
}

impl SourceContext {
    fn validate(&self) -> Result<(), ContractError> {
        validate_adapter_identity(&self.adapter_id, &self.adapter_version).map_err(|error| {
            match error {
                ContractError::InvalidIdentifier("adapter_id") => {
                    ContractError::InvalidIdentifier("source.adapter_id")
                }
                ContractError::InvalidIdentifier("adapter_version") => {
                    ContractError::InvalidIdentifier("source.adapter_version")
                }
                other => other,
            }
        })
    }
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum SourceFamily {
    Measurably,
    Codex,
    Claude,
    Chatgpt,
    Gemini,
    Grok,
    Deepseek,
    Perplexity,
    Copilot,
    Browser,
    OtherVersioned,
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum SourceSurface {
    Cli,
    Desktop,
    Browser,
    TerminalHost,
    ExplicitEditor,
    Import,
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum CaptureMethod {
    OfficialHook,
    BrowserExtension,
    NativeAccessibility,
    ExplicitEditor,
    CliExplicit,
    Import,
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum PromptLengthBucket {
    Tiny,
    Short,
    Medium,
    Long,
    VeryLong,
}

impl PromptLengthBucket {
    pub fn from_bytes(bytes: usize) -> Self {
        match bytes {
            0..=31 => Self::Tiny,
            32..=127 => Self::Short,
            128..=511 => Self::Medium,
            512..=2_047 => Self::Long,
            _ => Self::VeryLong,
        }
    }
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct DimensionScores {
    pub objective_clarity: u8,
    pub context_sufficiency: u8,
    pub constraints_and_authority: u8,
    pub acceptance_and_verification: u8,
    pub output_expectation: u8,
    pub iteration_leverage: u8,
}

impl DimensionScores {
    pub fn validate(&self) -> Result<(), ContractError> {
        for score in [
            self.objective_clarity,
            self.context_sufficiency,
            self.constraints_and_authority,
            self.acceptance_and_verification,
            self.output_expectation,
            self.iteration_leverage,
        ] {
            if score > 100 {
                return Err(ContractError::InvalidScore(score));
            }
        }
        Ok(())
    }
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct ReadinessScore {
    pub overall: u8,
    pub dimensions: DimensionScores,
    pub confidence: u8,
    pub engine_version: String,
    pub rubric_version: String,
    pub reason_ids: Vec<String>,
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct ModelProvenance {
    pub backend: String,
    pub model_id: Option<String>,
    pub model_revision: Option<String>,
    pub prompt_template_version: Option<String>,
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct DerivedInteraction {
    pub protocol_version: String,
    pub event_id: String,
    pub occurred_at_ms: u64,
    pub source: SourceContext,
    pub session_key: Option<String>,
    pub prompt_length_bucket: PromptLengthBucket,
    pub readiness: ReadinessScore,
    pub model: ModelProvenance,
}

pub const EVENT_SCHEMA_V1: &str = "1.0";
pub const EVENT_SCHEMA_CANONICAL_AES_V1: &str = "1.1";
pub const MAX_EVENT_ENVELOPE_BYTES: usize = 32 * 1024;
const MAX_VERSION_BYTES: usize = 64;
const MAX_SOURCE_VERSION_BUCKET_BYTES: usize = 32;
const MAX_RULE_IDS: usize = 64;
const MAX_RULE_ID_BYTES: usize = 128;
const MAX_RECOMMENDATION_IDS: usize = 16;

#[derive(Debug, Clone, Copy, Deserialize, Serialize, PartialEq, Eq)]
pub enum EventSchemaVersionV1 {
    #[serde(rename = "1.0")]
    V1_0,
    /// Content-free event shape carrying the canonical six AES dimensions.
    #[serde(rename = "1.1")]
    V1_1,
}

impl EventSchemaVersionV1 {
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::V1_0 => EVENT_SCHEMA_V1,
            Self::V1_1 => EVENT_SCHEMA_CANONICAL_AES_V1,
        }
    }
}

#[derive(Debug, Clone, Copy, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum EventTypeV1 {
    PromptEvaluated,
}

#[derive(Debug, Clone, Copy, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum SourceFamilyV1 {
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

#[derive(Debug, Clone, Copy, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum SourceSurfaceV1 {
    Cli,
    Desktop,
    Browser,
    TerminalHost,
    ExplicitEditor,
    Import,
}

#[derive(Debug, Clone, Copy, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum CaptureMethodV1 {
    OfficialHook,
    BrowserExtension,
    NativeAccessibility,
    ExplicitEditor,
    CliExplicit,
    Import,
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct EventSourceV1 {
    pub family: SourceFamilyV1,
    pub surface: SourceSurfaceV1,
    pub adapter_id: String,
    pub adapter_version: String,
    pub capture_method: CaptureMethodV1,
    pub source_version_bucket: String,
}

#[derive(Debug, Clone, Copy, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum TaskProfileV1 {
    Build,
    Decide,
    Create,
    Operate,
    Learn,
    Unknown,
}

/// Closed initial task-class registry for the readiness-v2/build rubric.
#[derive(Debug, Clone, Copy, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum TaskClassV1 {
    Implementation,
    Debugging,
    Unknown,
}

#[derive(Debug, Clone, Copy, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum SessionContextV1 {
    CurrentPromptOnly,
    BoundedLiveSession,
    Unknown,
}

#[derive(Debug, Clone, Copy, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum OsFamilyV1 {
    Macos,
    Windows,
    Linux,
}

#[derive(Debug, Clone, Copy, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum ArchitectureV1 {
    X86_64,
    Arm64,
    Unknown,
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct EventContextV1 {
    pub task_profile: TaskProfileV1,
    pub task_class: TaskClassV1,
    pub session_context: SessionContextV1,
    pub os_family: OsFamilyV1,
    pub architecture: ArchitectureV1,
}

#[derive(Debug, Clone, Copy, Deserialize, Serialize, PartialEq, Eq)]
pub enum MeasurementBucketV1 {
    #[serde(rename = "0_8")]
    ZeroToEight,
    #[serde(rename = "9_32")]
    NineToThirtyTwo,
    #[serde(rename = "33_64")]
    ThirtyThreeToSixtyFour,
    #[serde(rename = "65_128")]
    SixtyFiveToOneTwentyEight,
    #[serde(rename = "129_256")]
    OneTwentyNineToTwoFiftySix,
    #[serde(rename = "257_512")]
    TwoFiftySevenToFiveTwelve,
    #[serde(rename = "513_1024")]
    FiveThirteenToOneThousandTwentyFour,
    #[serde(rename = "1025_2048")]
    OneThousandTwentyFiveToTwoThousandFortyEight,
    #[serde(rename = "2049_4096")]
    TwoThousandFortyNineToFourThousandNinetySix,
    #[serde(rename = "4097_plus")]
    FourThousandNinetySevenPlus,
}

impl MeasurementBucketV1 {
    pub fn from_count(count: usize) -> Self {
        match count {
            0..=8 => Self::ZeroToEight,
            9..=32 => Self::NineToThirtyTwo,
            33..=64 => Self::ThirtyThreeToSixtyFour,
            65..=128 => Self::SixtyFiveToOneTwentyEight,
            129..=256 => Self::OneTwentyNineToTwoFiftySix,
            257..=512 => Self::TwoFiftySevenToFiveTwelve,
            513..=1_024 => Self::FiveThirteenToOneThousandTwentyFour,
            1_025..=2_048 => Self::OneThousandTwentyFiveToTwoThousandFortyEight,
            2_049..=4_096 => Self::TwoThousandFortyNineToFourThousandNinetySix,
            _ => Self::FourThousandNinetySevenPlus,
        }
    }
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct ReadinessV1 {
    pub overall: u8,
    pub objective_clarity: u8,
    pub context_sufficiency: u8,
    pub constraints_authority: u8,
    pub acceptance_verification: u8,
    pub output_expectation: u8,
    pub iteration_leverage: u8,
    pub confidence: u8,
}

/// Exact persisted projection of the canonical AES scorer. These names are
/// deliberately not aliases for the legacy readiness dimensions: treating the
/// two rubrics as positional equivalents would silently corrupt measurement.
#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct CanonicalAesV1 {
    pub overall: u8,
    pub specificity: u8,
    pub context_engineering: u8,
    pub task_decomposition: u8,
    pub iteration_quality: u8,
    pub token_efficiency: u8,
    pub output_specification: u8,
    pub recommendation_template_id: String,
}

#[derive(Debug, Clone, Copy, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum ModelTierV1 {
    Rules,
    Embedded,
    OsNative,
    LocalService,
    AdvancedLocal,
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct ModelProvenanceV1 {
    pub tier: ModelTierV1,
    pub runtime: String,
    pub model_id: String,
    pub model_version: String,
    pub model_sha256: String,
    pub prompt_template_version: String,
    pub structured_output_version: String,
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct PromptEvaluatedPayloadV1 {
    pub length_bucket: MeasurementBucketV1,
    pub token_bucket: MeasurementBucketV1,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub readiness: Option<ReadinessV1>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub canonical_aes: Option<CanonicalAesV1>,
    pub engine_version: String,
    pub rubric_version: String,
    pub policy_version: String,
    pub fired_rule_ids: Vec<String>,
    pub model: Option<ModelProvenanceV1>,
}

/// Content-free coaching metadata suitable for adapter responses and retry
/// receipts. The UI owns the localized copy for each versioned template ID;
/// prompt-derived prose is intentionally excluded from this contract.
#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct CoachingResultV1 {
    pub overall: u8,
    pub reason_ids: Vec<String>,
    pub recommendation_template_ids: Vec<String>,
}

impl CoachingResultV1 {
    pub fn new(
        overall: u8,
        reason_ids: Vec<String>,
        recommendation_template_ids: Vec<String>,
    ) -> Result<Self, EventValidationError> {
        let result = Self {
            overall,
            reason_ids,
            recommendation_template_ids,
        };
        result.validate()?;
        Ok(result)
    }

    pub fn validate(&self) -> Result<(), EventValidationError> {
        if self.overall > 100
            || self.reason_ids.len() > MAX_RULE_IDS
            || self
                .reason_ids
                .iter()
                .any(|id| !is_safe_registry_id(id, MAX_RULE_ID_BYTES))
            || self.recommendation_template_ids.len() > MAX_RECOMMENDATION_IDS
            || self
                .recommendation_template_ids
                .iter()
                .any(|id| !is_known_recommendation_template_id(id))
        {
            return Err(EventValidationError::InvalidValue);
        }
        Ok(())
    }
}

/// Adapter-produced v1 fields. `recorded_at` is intentionally absent and any
/// supplied field with that name is rejected by the closed deserializer.
#[derive(Debug, Clone, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct UnrecordedPromptEvaluatedV1 {
    pub schema_version: EventSchemaVersionV1,
    pub event_id: String,
    pub event_type: EventTypeV1,
    pub occurred_at: String,
    pub session_ref: Option<String>,
    pub source: EventSourceV1,
    pub context: EventContextV1,
    pub payload: PromptEvaluatedPayloadV1,
}

/// Timestamp capability passed by the core after it reads its own clock.
/// Adapters cannot provide this field through the unrecorded JSON contract.
pub struct CoreRecordedAt(String);

impl CoreRecordedAt {
    pub fn from_utc_millis(value: impl Into<String>) -> Result<Self, EventValidationError> {
        let value = value.into();
        validate_utc_millis(&value)?;
        Ok(Self(value))
    }

    pub fn from_unix_millis(value: u64) -> Result<Self, EventValidationError> {
        Ok(Self(format_utc_millis(value)?))
    }
}

/// Validated source occurrence time. Unlike `CoreRecordedAt`, this may be
/// derived from the adapter-provided epoch timestamp.
pub struct EventOccurredAt(String);

impl EventOccurredAt {
    pub fn from_unix_millis(value: u64) -> Result<Self, EventValidationError> {
        Ok(Self(format_utc_millis(value)?))
    }
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct PromptEvaluatedEventV1 {
    schema_version: EventSchemaVersionV1,
    event_id: String,
    event_type: EventTypeV1,
    occurred_at: String,
    recorded_at: String,
    session_ref: Option<String>,
    source: EventSourceV1,
    context: EventContextV1,
    payload: PromptEvaluatedPayloadV1,
}

impl UnrecordedPromptEvaluatedV1 {
    #[allow(clippy::too_many_arguments)]
    pub fn new(
        event_id: String,
        occurred_at: EventOccurredAt,
        session_ref: Option<String>,
        source: EventSourceV1,
        context: EventContextV1,
        payload: PromptEvaluatedPayloadV1,
    ) -> Result<Self, EventValidationError> {
        let schema_version = match (&payload.readiness, &payload.canonical_aes) {
            (Some(_), None) => EventSchemaVersionV1::V1_0,
            (None, Some(_)) => EventSchemaVersionV1::V1_1,
            _ => return Err(EventValidationError::InvalidValue),
        };
        let draft = Self {
            schema_version,
            event_id,
            event_type: EventTypeV1::PromptEvaluated,
            occurred_at: occurred_at.0,
            session_ref,
            source,
            context,
            payload,
        };
        draft.validate()?;
        Ok(draft)
    }

    pub fn parse_json(input: &[u8]) -> Result<Self, EventValidationError> {
        if input.len() > MAX_EVENT_ENVELOPE_BYTES {
            return Err(EventValidationError::PayloadTooLarge);
        }
        let value: serde_json::Value =
            serde_json::from_slice(input).map_err(|_| EventValidationError::InvalidJson)?;
        scan_prohibited_keys(&value)?;
        let draft: Self =
            serde_json::from_value(value).map_err(|_| EventValidationError::InvalidValue)?;
        draft.validate()?;
        Ok(draft)
    }

    pub fn record(
        self,
        recorded_at: CoreRecordedAt,
    ) -> Result<PromptEvaluatedEventV1, EventValidationError> {
        self.validate()?;
        let event = PromptEvaluatedEventV1 {
            schema_version: self.schema_version,
            event_id: self.event_id,
            event_type: self.event_type,
            occurred_at: self.occurred_at,
            recorded_at: recorded_at.0,
            session_ref: self.session_ref,
            source: self.source,
            context: self.context,
            payload: self.payload,
        };
        event.validate()?;
        Ok(event)
    }

    fn validate(&self) -> Result<(), EventValidationError> {
        validate_uuid_v4(&self.event_id)?;
        validate_utc_millis(&self.occurred_at)?;
        validate_session_ref(self.session_ref.as_deref())?;
        validate_event_source(&self.source)?;
        validate_prompt_evaluated_payload(self.schema_version, &self.payload)
    }
}

impl PromptEvaluatedEventV1 {
    pub fn schema_version(&self) -> EventSchemaVersionV1 {
        self.schema_version
    }

    pub fn event_id(&self) -> &str {
        &self.event_id
    }

    pub fn occurred_at(&self) -> &str {
        &self.occurred_at
    }

    pub fn recorded_at(&self) -> &str {
        &self.recorded_at
    }

    pub fn readiness(&self) -> Option<&ReadinessV1> {
        self.payload.readiness.as_ref()
    }

    pub fn canonical_aes(&self) -> Option<&CanonicalAesV1> {
        self.payload.canonical_aes.as_ref()
    }

    pub fn overall(&self) -> Option<u8> {
        self.payload
            .readiness
            .as_ref()
            .map(|score| score.overall)
            .or_else(|| {
                self.payload
                    .canonical_aes
                    .as_ref()
                    .map(|score| score.overall)
            })
    }

    /// Derives the complete content-free coaching receipt from the durable
    /// event. Keeping this mapping on the validated contract prevents IPC
    /// callers from accepting a recommendation that the event did not earn.
    pub fn content_free_coaching(&self) -> Result<CoachingResultV1, EventValidationError> {
        self.validate()?;
        if let Some(aes) = &self.payload.canonical_aes {
            return CoachingResultV1::new(
                aes.overall,
                Vec::new(),
                vec![aes.recommendation_template_id.clone()],
            );
        }
        let readiness = self
            .payload
            .readiness
            .as_ref()
            .ok_or(EventValidationError::InvalidValue)?;
        let mut recommendations = Vec::new();
        for reason in &self.payload.fired_rule_ids {
            let recommendation = match reason.as_str() {
                "readiness.objective.missing" | "readiness.constraints.missing" => {
                    Some("improve.specificity")
                }
                "readiness.context.missing" => Some("improve.context_engineering"),
                "readiness.verification.missing" | "readiness.iteration.missing" => {
                    Some("improve.iteration_quality")
                }
                "readiness.output.missing" => Some("improve.output_specification"),
                "readiness.efficiency.verbose" => Some("improve.token_efficiency"),
                "readiness.decomposition.multiple_tasks" => Some("improve.task_decomposition"),
                _ => None,
            };
            if let Some(recommendation) = recommendation
                && !recommendations.iter().any(|value| value == recommendation)
            {
                recommendations.push(recommendation.to_owned());
            }
        }
        CoachingResultV1::new(
            readiness.overall,
            self.payload.fired_rule_ids.clone(),
            recommendations,
        )
    }

    pub fn fired_rule_ids(&self) -> &[String] {
        &self.payload.fired_rule_ids
    }

    pub fn source(&self) -> &EventSourceV1 {
        &self.source
    }

    pub fn context(&self) -> &EventContextV1 {
        &self.context
    }

    pub fn engine_version(&self) -> &str {
        &self.payload.engine_version
    }

    pub fn rubric_version(&self) -> &str {
        &self.payload.rubric_version
    }

    pub fn validate(&self) -> Result<(), EventValidationError> {
        validate_uuid_v4(&self.event_id)?;
        validate_utc_millis(&self.occurred_at)?;
        validate_utc_millis(&self.recorded_at)?;
        validate_session_ref(self.session_ref.as_deref())?;
        validate_event_source(&self.source)?;
        validate_prompt_evaluated_payload(self.schema_version, &self.payload)?;
        let bytes = serde_json::to_vec(self).map_err(|_| EventValidationError::InvalidValue)?;
        if bytes.len() > MAX_EVENT_ENVELOPE_BYTES {
            return Err(EventValidationError::PayloadTooLarge);
        }
        let value: serde_json::Value =
            serde_json::from_slice(&bytes).map_err(|_| EventValidationError::InvalidValue)?;
        scan_prohibited_keys(&value)
    }

    pub fn canonical_json(&self) -> Result<Vec<u8>, EventValidationError> {
        self.validate()?;
        let bytes = serde_json::to_vec(self).map_err(|_| EventValidationError::InvalidValue)?;
        if bytes.len() > MAX_EVENT_ENVELOPE_BYTES {
            return Err(EventValidationError::PayloadTooLarge);
        }
        Ok(bytes)
    }

    /// Decodes only canonical bytes already read from the encrypted store.
    pub fn decode_stored(input: &[u8]) -> Result<Self, EventValidationError> {
        if input.len() > MAX_EVENT_ENVELOPE_BYTES {
            return Err(EventValidationError::PayloadTooLarge);
        }
        let value: serde_json::Value =
            serde_json::from_slice(input).map_err(|_| EventValidationError::InvalidJson)?;
        scan_prohibited_keys(&value)?;
        let event: Self =
            serde_json::from_value(value).map_err(|_| EventValidationError::InvalidValue)?;
        event.validate()?;
        Ok(event)
    }
}

#[derive(Debug, Error, PartialEq, Eq)]
pub enum EventValidationError {
    #[error("event JSON is invalid")]
    InvalidJson,
    #[error("event contains a prohibited key")]
    PrivacyViolation,
    #[error("event contains an invalid value")]
    InvalidValue,
    #[error("event exceeds the maximum encoded size")]
    PayloadTooLarge,
}

fn validate_event_source(source: &EventSourceV1) -> Result<(), EventValidationError> {
    if !is_reverse_dns(&source.adapter_id)
        || !is_semver(&source.adapter_version)
        || source.source_version_bucket.is_empty()
        || source.source_version_bucket.len() > MAX_SOURCE_VERSION_BUCKET_BYTES
        || source
            .source_version_bucket
            .split('.')
            .any(|part| part.is_empty() || !part.bytes().all(|byte| byte.is_ascii_digit()))
    {
        return Err(EventValidationError::InvalidValue);
    }
    Ok(())
}

fn validate_prompt_evaluated_payload(
    schema_version: EventSchemaVersionV1,
    payload: &PromptEvaluatedPayloadV1,
) -> Result<(), EventValidationError> {
    let scores: &[u8] = match (schema_version, &payload.readiness, &payload.canonical_aes) {
        (EventSchemaVersionV1::V1_0, Some(readiness), None) => &[
            readiness.overall,
            readiness.objective_clarity,
            readiness.context_sufficiency,
            readiness.constraints_authority,
            readiness.acceptance_verification,
            readiness.output_expectation,
            readiness.iteration_leverage,
            readiness.confidence,
        ],
        (EventSchemaVersionV1::V1_1, None, Some(aes)) if payload.fired_rule_ids.is_empty() => &[
            aes.overall,
            aes.specificity,
            aes.context_engineering,
            aes.task_decomposition,
            aes.iteration_quality,
            aes.token_efficiency,
            aes.output_specification,
        ],
        _ => return Err(EventValidationError::InvalidValue),
    };
    for score in scores {
        if *score > 100 {
            return Err(EventValidationError::InvalidValue);
        }
    }
    if !is_semver(&payload.engine_version)
        || !is_version_label(&payload.rubric_version)
        || !is_version_label(&payload.policy_version)
        || payload.fired_rule_ids.len() > MAX_RULE_IDS
        || payload
            .fired_rule_ids
            .iter()
            .any(|id| !is_safe_registry_id(id, MAX_RULE_ID_BYTES))
    {
        return Err(EventValidationError::InvalidValue);
    }
    if let Some(aes) = &payload.canonical_aes
        && !is_known_recommendation_template_id(&aes.recommendation_template_id)
    {
        return Err(EventValidationError::InvalidValue);
    }
    if let Some(model) = &payload.model
        && (!is_safe_registry_id(&model.runtime, MAX_IDENTIFIER_BYTES)
            || !is_safe_registry_id(&model.model_id, MAX_IDENTIFIER_BYTES)
            || !is_semver(&model.model_version)
            || model.model_sha256.len() != 64
            || !model
                .model_sha256
                .bytes()
                .all(|byte| byte.is_ascii_hexdigit() && !byte.is_ascii_uppercase())
            || !is_safe_registry_id(&model.prompt_template_version, MAX_VERSION_BYTES)
            || !is_numeric_version(&model.structured_output_version))
    {
        return Err(EventValidationError::InvalidValue);
    }
    Ok(())
}

fn validate_uuid_v4(value: &str) -> Result<(), EventValidationError> {
    let bytes = value.as_bytes();
    let valid = bytes.len() == 36
        && bytes[14] == b'4'
        && matches!(bytes[19], b'8' | b'9' | b'a' | b'b')
        && bytes.iter().enumerate().all(|(index, byte)| match index {
            8 | 13 | 18 | 23 => *byte == b'-',
            _ => byte.is_ascii_hexdigit() && !byte.is_ascii_uppercase(),
        });
    if valid {
        Ok(())
    } else {
        Err(EventValidationError::InvalidValue)
    }
}

fn validate_utc_millis(value: &str) -> Result<(), EventValidationError> {
    let bytes = value.as_bytes();
    if bytes.len() != 24
        || bytes[4] != b'-'
        || bytes[7] != b'-'
        || bytes[10] != b'T'
        || bytes[13] != b':'
        || bytes[16] != b':'
        || bytes[19] != b'.'
        || bytes[23] != b'Z'
        || bytes.iter().enumerate().any(|(index, byte)| {
            !matches!(index, 4 | 7 | 10 | 13 | 16 | 19 | 23) && !byte.is_ascii_digit()
        })
    {
        return Err(EventValidationError::InvalidValue);
    }
    let parse = |start: usize, end: usize| -> Result<u32, EventValidationError> {
        std::str::from_utf8(&bytes[start..end])
            .ok()
            .and_then(|part| part.parse().ok())
            .ok_or(EventValidationError::InvalidValue)
    };
    let year = parse(0, 4)?;
    let month = parse(5, 7)?;
    let day = parse(8, 10)?;
    let hour = parse(11, 13)?;
    let minute = parse(14, 16)?;
    let second = parse(17, 19)?;
    let leap = year.is_multiple_of(4) && (!year.is_multiple_of(100) || year.is_multiple_of(400));
    let maximum_day = match month {
        1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
        4 | 6 | 9 | 11 => 30,
        2 if leap => 29,
        2 => 28,
        _ => 0,
    };
    if year == 0 || day == 0 || day > maximum_day || hour > 23 || minute > 59 || second > 59 {
        return Err(EventValidationError::InvalidValue);
    }
    Ok(())
}

fn format_utc_millis(value: u64) -> Result<String, EventValidationError> {
    // 9999-12-31T23:59:59.999Z is the largest value admitted by the fixed
    // four-digit-year event contract.
    const MAX_UNIX_MILLIS: u64 = 253_402_300_799_999;
    if value == 0 || value > MAX_UNIX_MILLIS {
        return Err(EventValidationError::InvalidValue);
    }

    let seconds = value / 1_000;
    let millis = value % 1_000;
    let days = (seconds / 86_400) as i64;
    let seconds_of_day = seconds % 86_400;

    // Howard Hinnant's civil-from-days algorithm, with day zero at the Unix
    // epoch. All supported timestamps are non-negative.
    let z = days + 719_468;
    let era = z / 146_097;
    let day_of_era = z - era * 146_097;
    let year_of_era =
        (day_of_era - day_of_era / 1_460 + day_of_era / 36_524 - day_of_era / 146_096) / 365;
    let mut year = year_of_era + era * 400;
    let day_of_year = day_of_era - (365 * year_of_era + year_of_era / 4 - year_of_era / 100);
    let month_prime = (5 * day_of_year + 2) / 153;
    let day = day_of_year - (153 * month_prime + 2) / 5 + 1;
    let month = month_prime + if month_prime < 10 { 3 } else { -9 };
    year += i64::from(month <= 2);

    let hour = seconds_of_day / 3_600;
    let minute = (seconds_of_day % 3_600) / 60;
    let second = seconds_of_day % 60;
    let formatted =
        format!("{year:04}-{month:02}-{day:02}T{hour:02}:{minute:02}:{second:02}.{millis:03}Z");
    validate_utc_millis(&formatted)?;
    Ok(formatted)
}

fn validate_session_ref(value: Option<&str>) -> Result<(), EventValidationError> {
    if let Some(value) = value
        && (value.len() != 43
            || !value
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_')))
    {
        return Err(EventValidationError::InvalidValue);
    }
    Ok(())
}

fn is_reverse_dns(value: &str) -> bool {
    value.len() <= MAX_IDENTIFIER_BYTES
        && value.split('.').count() >= 2
        && value.split('.').all(|part| {
            !part.is_empty()
                && part.as_bytes()[0].is_ascii_lowercase()
                && part
                    .bytes()
                    .all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit() || byte == b'-')
                && !part.ends_with('-')
        })
}

fn is_safe_registry_id(value: &str, maximum: usize) -> bool {
    !value.is_empty()
        && value.len() <= maximum
        && value.as_bytes()[0].is_ascii_lowercase()
        && value.bytes().all(|byte| {
            byte.is_ascii_lowercase() || byte.is_ascii_digit() || matches!(byte, b'.' | b'_' | b'-')
        })
}

fn is_known_recommendation_template_id(value: &str) -> bool {
    matches!(
        value,
        "improve.specificity"
            | "improve.context_engineering"
            | "improve.task_decomposition"
            | "improve.iteration_quality"
            | "improve.token_efficiency"
            | "improve.output_specification"
    )
}

fn is_version_label(value: &str) -> bool {
    if value.is_empty() || value.len() > MAX_VERSION_BYTES || !value.is_ascii() {
        return false;
    }
    if is_semver(value) {
        return true;
    }
    value
        .split_once('-')
        .is_some_and(|(label, version)| is_safe_registry_id(label, 32) && is_semver(version))
}

fn is_semver(value: &str) -> bool {
    let (without_build, build) = value
        .split_once('+')
        .map_or((value, None), |(left, right)| (left, Some(right)));
    let (core, prerelease) = without_build
        .split_once('-')
        .map_or((without_build, None), |(left, right)| (left, Some(right)));
    let core_parts: Vec<&str> = core.split('.').collect();
    if core_parts.len() != 3 || core_parts.iter().any(|part| !is_semver_number(part)) {
        return false;
    }
    let valid_identifiers = |part: &str, numeric_leading_zero_forbidden: bool| {
        !part.is_empty()
            && part.split('.').all(|identifier| {
                !identifier.is_empty()
                    && identifier
                        .bytes()
                        .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-')
                    && (!numeric_leading_zero_forbidden
                        || !identifier.bytes().all(|byte| byte.is_ascii_digit())
                        || identifier == "0"
                        || !identifier.starts_with('0'))
            })
    };
    prerelease.is_none_or(|part| valid_identifiers(part, true))
        && build.is_none_or(|part| valid_identifiers(part, false))
}

fn is_semver_number(value: &str) -> bool {
    !value.is_empty()
        && value.bytes().all(|byte| byte.is_ascii_digit())
        && (value == "0" || !value.starts_with('0'))
}

fn is_numeric_version(value: &str) -> bool {
    let parts: Vec<&str> = value.split('.').collect();
    parts.len() == 2 && parts.iter().all(|part| is_semver_number(part))
}

fn scan_prohibited_keys(value: &serde_json::Value) -> Result<(), EventValidationError> {
    match value {
        serde_json::Value::Object(object) => {
            for (key, nested) in object {
                if !key.is_ascii() || is_prohibited_key(key) {
                    return Err(EventValidationError::PrivacyViolation);
                }
                scan_prohibited_keys(nested)?;
            }
        }
        serde_json::Value::Array(values) => {
            for nested in values {
                scan_prohibited_keys(nested)?;
            }
        }
        _ => {}
    }
    Ok(())
}

fn is_prohibited_key(key: &str) -> bool {
    let canonical: String = key
        .bytes()
        .filter(|byte| byte.is_ascii_alphanumeric())
        .map(|byte| byte.to_ascii_lowercase() as char)
        .collect();
    matches!(
        canonical.as_str(),
        "prompt"
            | "rawprompt"
            | "prompttext"
            | "completion"
            | "content"
            | "excerpt"
            | "clipboard"
            | "screenshot"
            | "command"
            | "args"
            | "stdout"
            | "stderr"
            | "path"
            | "repo"
            | "windowtitle"
            | "embedding"
    )
}

#[derive(Debug, Error, PartialEq, Eq)]
pub enum ContractError {
    #[error("unsupported transient protocol version")]
    UnsupportedProtocol,
    #[error("{0} is missing or exceeds the allowed length")]
    InvalidIdentifier(&'static str),
    #[error("extension origin is invalid")]
    InvalidExtensionOrigin,
    #[error("occurred_at_ms must be non-zero")]
    MissingTimestamp,
    #[error("prompt must contain non-whitespace text")]
    EmptyPrompt,
    #[error("prompt is {actual} bytes; maximum is {maximum}")]
    PromptTooLarge { actual: usize, maximum: usize },
    #[error("score {0} is outside 0..=100")]
    InvalidScore(u8),
}

fn validate_identifier(field: &'static str, value: &str) -> Result<(), ContractError> {
    if value.is_empty()
        || value.len() > MAX_IDENTIFIER_BYTES
        || !value
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'.' | b'_' | b':' | b'-'))
    {
        return Err(ContractError::InvalidIdentifier(field));
    }
    Ok(())
}

fn validate_uuid(field: &'static str, value: &str) -> Result<(), ContractError> {
    let bytes = value.as_bytes();
    let valid = bytes.len() == 36
        && bytes.iter().enumerate().all(|(index, byte)| match index {
            8 | 13 | 18 | 23 => *byte == b'-',
            _ => byte.is_ascii_hexdigit() && !byte.is_ascii_uppercase(),
        });
    if !valid {
        return Err(ContractError::InvalidIdentifier(field));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn valid_json(prompt: &str) -> String {
        serde_json::json!({
            "protocol_version": "phase0.transient.1",
            "event_id": "11111111-1111-4111-8111-111111111111",
            "occurred_at_ms": 1_700_000_000_000_u64,
            "source": {
                "family": "codex",
                "surface": "cli",
                "adapter_id": "dev.measurably.codex-hook",
                "adapter_version": "0.1.0",
                "capture_method": "official_hook"
            },
            "session_ref": "source-session-1",
            "prompt": prompt
        })
        .to_string()
    }

    #[test]
    fn rejects_oversized_prompt() {
        let input: PromptInput =
            serde_json::from_str(&valid_json(&"x".repeat(MAX_PROMPT_BYTES + 1))).unwrap();
        assert!(matches!(
            input.validate(),
            Err(ContractError::PromptTooLarge { .. })
        ));
    }

    #[test]
    fn transient_prompt_and_session_buffers_are_zeroized_before_release() {
        let mut input: PromptInput =
            serde_json::from_str(&valid_json("raw-canary-sensitive-prompt")).unwrap();
        input.clear_sensitive_fields();
        assert!(input.prompt.is_empty());
        assert_eq!(input.session_ref.as_deref(), Some(""));
    }

    #[test]
    fn prompt_input_cannot_accept_unknown_fields() {
        let value = serde_json::json!({
            "protocol_version": "phase0.transient.1",
            "event_id": "11111111-1111-4111-8111-111111111111",
            "occurred_at_ms": 1,
            "source": {
                "family": "measurably",
                "surface": "explicit_editor",
                "adapter_id": "dev.measurably.cli",
                "adapter_version": "0.1.0",
                "capture_method": "cli_explicit"
            },
            "session_ref": null,
            "prompt": "Review this change",
            "unexpected": true
        });
        assert!(serde_json::from_value::<PromptInput>(value).is_err());
    }

    #[test]
    fn rejects_prompt_like_identifiers_and_unknown_surfaces() {
        let prompt_like_id = valid_json("Review this change").replace(
            "11111111-1111-4111-8111-111111111111",
            "private prompt content",
        );
        let input: PromptInput = serde_json::from_str(&prompt_like_id).unwrap();
        assert_eq!(
            input.validate(),
            Err(ContractError::InvalidIdentifier("event_id"))
        );

        let unknown_surface =
            valid_json("Review this change").replace("\"cli\"", "\"secret project\"");
        assert!(serde_json::from_str::<PromptInput>(&unknown_surface).is_err());
    }

    #[test]
    fn chromium_origin_must_be_one_exact_extension_id() {
        assert!(
            validate_chromium_extension_origin(
                "chrome-extension://abcdefghijklmnopabcdefghijklmnop/"
            )
            .is_ok()
        );
        for invalid in [
            "chrome-extension://*/",
            "chrome-extension://abcdefghijklmnopabcdefghijklmnop",
            "https://abcdefghijklmnopabcdefghijklmnop/",
            "chrome-extension://ABCDEFGHIJKLMNOPABCDEFGHIJKLMNOP/",
        ] {
            assert_eq!(
                validate_chromium_extension_origin(invalid),
                Err(ContractError::InvalidExtensionOrigin)
            );
        }
    }

    #[test]
    fn native_handshake_frames_reject_unknown_fields() {
        let hello = serde_json::json!({
            "type": "hello",
            "protocol_version": "native-auth.1",
            "extension_origin": "chrome-extension://abcdefghijklmnopabcdefghijklmnop/",
            "adapter_id": "dev.measurably.browser-host",
            "adapter_version": "0.1.0",
            "client_nonce": "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
            "prompt": "must never be accepted here"
        });
        assert!(serde_json::from_value::<NativeClientMessage>(hello).is_err());
    }

    fn valid_v1() -> serde_json::Value {
        serde_json::json!({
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
                "engine_version":"2.0.0-alpha.1","rubric_version":"build-1.0.0",
                "policy_version":"observe-1.0.0","fired_rule_ids":["build.acceptance.explicit"],"model":null}
        })
    }

    fn valid_canonical_aes_v1() -> serde_json::Value {
        serde_json::json!({
            "schema_version":"1.1","event_id":"018f47ec-7d2a-4bf8-a7f0-f2b45c7c9101",
            "event_type":"prompt_evaluated","occurred_at":"2026-09-02T14:31:22.184Z",
            "session_ref":"AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
            "source":{"family":"codex","surface":"cli","adapter_id":"dev.measurably.codex-hook",
                "adapter_version":"1.0.0","capture_method":"official_hook","source_version_bucket":"1.0"},
            "context":{"task_profile":"unknown","task_class":"unknown","session_context":"current_prompt_only",
                "os_family":"linux","architecture":"x86_64"},
            "payload":{"length_bucket":"33_64","token_bucket":"9_32",
                "canonical_aes":{"overall":78,"specificity":86,"context_engineering":74,
                    "task_decomposition":82,"iteration_quality":71,"token_efficiency":75,
                    "output_specification":80,"recommendation_template_id":"improve.iteration_quality"},
                "engine_version":"2.0.0-alpha.1","rubric_version":"build-1.0.0",
                "policy_version":"observe-1.0.0","fired_rule_ids":[],"model":null}
        })
    }

    #[test]
    fn v1_records_only_after_core_timestamp_assignment() {
        let bytes = valid_v1().to_string();
        let draft = UnrecordedPromptEvaluatedV1::parse_json(bytes.as_bytes()).unwrap();
        let event = draft
            .record(CoreRecordedAt::from_utc_millis("2026-09-02T14:31:22.207Z").unwrap())
            .unwrap();
        let canonical = String::from_utf8(event.canonical_json().unwrap()).unwrap();
        assert!(canonical.contains("\"schema_version\":\"1.0\""));
        assert!(canonical.contains("\"recorded_at\":\"2026-09-02T14:31:22.207Z\""));
        assert!(!canonical.contains("phase0.transient.1"));
    }

    #[test]
    fn canonical_aes_schema_preserves_exact_names_and_excludes_legacy_projection() {
        let draft = UnrecordedPromptEvaluatedV1::parse_json(
            valid_canonical_aes_v1().to_string().as_bytes(),
        )
        .unwrap();
        let event = draft
            .record(CoreRecordedAt::from_utc_millis("2026-09-02T14:31:22.207Z").unwrap())
            .unwrap();
        assert_eq!(event.schema_version(), EventSchemaVersionV1::V1_1);
        assert!(event.readiness().is_none());
        assert_eq!(event.canonical_aes().unwrap().specificity, 86);
        let encoded = String::from_utf8(event.canonical_json().unwrap()).unwrap();
        assert!(encoded.contains("\"schema_version\":\"1.1\""));
        assert!(encoded.contains("\"context_engineering\":74"));
        assert!(!encoded.contains("objective_clarity"));
        assert!(!encoded.contains("private.hook.canary"));
    }

    #[test]
    fn scoring_schema_and_payload_shape_are_closed_and_cannot_be_mixed() {
        let mut legacy_with_aes = valid_v1();
        legacy_with_aes["payload"]["canonical_aes"] =
            valid_canonical_aes_v1()["payload"]["canonical_aes"].clone();
        assert!(matches!(
            UnrecordedPromptEvaluatedV1::parse_json(legacy_with_aes.to_string().as_bytes()),
            Err(EventValidationError::InvalidValue)
        ));

        let mut canonical_with_legacy = valid_canonical_aes_v1();
        canonical_with_legacy["payload"]["readiness"] = valid_v1()["payload"]["readiness"].clone();
        assert!(matches!(
            UnrecordedPromptEvaluatedV1::parse_json(canonical_with_legacy.to_string().as_bytes()),
            Err(EventValidationError::InvalidValue)
        ));

        let mut unknown_recommendation = valid_canonical_aes_v1();
        unknown_recommendation["payload"]["canonical_aes"]["recommendation_template_id"] =
            serde_json::json!("prompt-derived prose must not become a template");
        assert!(matches!(
            UnrecordedPromptEvaluatedV1::parse_json(unknown_recommendation.to_string().as_bytes()),
            Err(EventValidationError::InvalidValue)
        ));

        let mut undefined_canonical_rules = valid_canonical_aes_v1();
        undefined_canonical_rules["payload"]["fired_rule_ids"] =
            serde_json::json!(["readiness.context.missing"]);
        assert!(matches!(
            UnrecordedPromptEvaluatedV1::parse_json(
                undefined_canonical_rules.to_string().as_bytes()
            ),
            Err(EventValidationError::InvalidValue)
        ));
    }

    #[test]
    fn v1_rejects_adapter_recorded_at_and_nested_prohibited_keys() {
        let mut supplied_time = valid_v1();
        supplied_time["recorded_at"] = serde_json::json!("2026-09-02T14:31:22.207Z");
        assert!(matches!(
            UnrecordedPromptEvaluatedV1::parse_json(supplied_time.to_string().as_bytes()),
            Err(EventValidationError::InvalidValue)
        ));

        let mut prohibited = valid_v1();
        prohibited["payload"]["metadata"] = serde_json::json!({"rawPrompt":null});
        assert!(matches!(
            UnrecordedPromptEvaluatedV1::parse_json(prohibited.to_string().as_bytes()),
            Err(EventValidationError::PrivacyViolation)
        ));
    }

    #[test]
    fn v1_rejects_non_v4_ids_and_non_millisecond_utc_times() {
        let mut value = valid_v1();
        value["event_id"] = serde_json::json!("018f47ec-7d2a-3bf8-a7f0-f2b45c7c9101");
        assert!(UnrecordedPromptEvaluatedV1::parse_json(value.to_string().as_bytes()).is_err());
        let mut value = valid_v1();
        value["occurred_at"] = serde_json::json!("2026-09-02T14:31:22Z");
        assert!(UnrecordedPromptEvaluatedV1::parse_json(value.to_string().as_bytes()).is_err());
    }

    #[test]
    fn epoch_millis_are_formatted_without_adapter_owned_recorded_time() {
        let occurred = EventOccurredAt::from_unix_millis(1_700_000_000_000).unwrap();
        let recorded = CoreRecordedAt::from_unix_millis(1_700_000_000_123).unwrap();
        assert_eq!(occurred.0, "2023-11-14T22:13:20.000Z");
        assert_eq!(recorded.0, "2023-11-14T22:13:20.123Z");
        assert!(EventOccurredAt::from_unix_millis(0).is_err());
        assert!(CoreRecordedAt::from_unix_millis(253_402_300_800_000).is_err());
    }

    #[test]
    fn coaching_contract_is_content_free_and_bounded() {
        let result = CoachingResultV1::new(
            61,
            vec!["readiness.context.missing".to_owned()],
            vec!["improve.context_engineering".to_owned()],
        )
        .unwrap();
        let json = serde_json::to_string(&result).unwrap();
        assert_eq!(
            json,
            r#"{"overall":61,"reason_ids":["readiness.context.missing"],"recommendation_template_ids":["improve.context_engineering"]}"#
        );
        assert!(
            CoachingResultV1::new(61, vec!["private prompt text".to_owned()], Vec::new(),).is_err()
        );
    }
}
