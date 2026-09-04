//! Privacy-sensitive processing core for Measurably Everywhere.

mod canonical_aes;
mod local_rewrite;

pub use canonical_aes::{
    CANONICAL_AES_ENGINE_VERSION_V1, CANONICAL_AES_RUBRIC_VERSION_V1, CanonicalAesDimensionsV1,
    CanonicalAesScoreError, CanonicalAesScoreV1, CanonicalAesScorerV1,
};
pub use local_rewrite::{
    LocalPromptRewriteBackend, LocalRewriteProvenance, LocalRewriteRegistry,
    LocalRewriteRegistryEntry, PromptRewriteAction, PromptRewriteCancellation,
    PromptRewriteDeadline, PromptRewriteError, PromptRewriteInvocation, PromptRewriteRequest,
    PromptRewriteResponseWriter, PromptRewriteResult, PromptRewriteSelection,
    SelectedRewriteBackend, execute_local_prompt_rewrite, select_prompt_rewrite_model,
};

use std::{
    collections::HashMap,
    time::{SystemTime, UNIX_EPOCH},
};

use base64::{Engine as _, engine::general_purpose::URL_SAFE_NO_PAD};
use hmac::{Hmac, Mac};
use measurably_contracts::{
    ArchitectureV1, CanonicalAesV1, CaptureMethod, CaptureMethodV1, CoachingResultV1,
    ContractError, CoreRecordedAt, DerivedInteraction, DimensionScores, EventContextV1,
    EventOccurredAt, EventSourceV1, EventValidationError, MAX_NATIVE_AUTH_VALUE_BYTES,
    MeasurementBucketV1, ModelProvenance, NATIVE_NONCE_BYTES, OsFamilyV1, PromptEvaluatedEventV1,
    PromptEvaluatedPayloadV1, PromptInput, PromptLengthBucket, ReadinessScore, ReadinessV1,
    SessionContextV1, SourceFamily, SourceFamilyV1, SourceSurface, SourceSurfaceV1,
    TRANSIENT_PROTOCOL_VERSION, TaskClassV1, TaskProfileV1, UnrecordedPromptEvaluatedV1,
};
use sha2::Sha256;
use thiserror::Error;
use zeroize::Zeroizing;

type HmacSha256 = Hmac<Sha256>;

pub const PROTOTYPE_ENGINE_VERSION: &str = "phase0-rust-prototype.1";
pub const RUBRIC_VERSION: &str = "readiness-v2-draft.1";
pub const OFFLINE_ENGINE_VERSION_V1: &str = "0.2.0-prototype.1";
pub const OFFLINE_RUBRIC_VERSION_V1: &str = "prototype-1.0.0";
pub const OFFLINE_POLICY_VERSION_V1: &str = "observe-1.0.0";

const NATIVE_AUTH_DOMAIN: &[u8] = b"measurably.native-auth.1";
const NATIVE_AUTH_CLIENT_ROLE: &[u8] = b"client";
const NATIVE_AUTH_SERVER_ROLE: &[u8] = b"server";

/// Secret material obtained by the host's runtime credential provider. The
/// type intentionally has no `Debug`, `Clone`, or serialization implementation.
pub struct InstallSecret(Vec<u8>);

impl InstallSecret {
    pub fn new(secret: impl AsRef<[u8]>) -> Result<Self, NativeAuthError> {
        let secret = secret.as_ref();
        if secret.len() < NATIVE_NONCE_BYTES || secret.len() > MAX_NATIVE_AUTH_VALUE_BYTES {
            return Err(NativeAuthError::InvalidSecret);
        }
        Ok(Self(secret.to_vec()))
    }

    pub fn from_base64url(encoded: &str) -> Result<Self, NativeAuthError> {
        if encoded.is_empty() || encoded.len() > MAX_NATIVE_AUTH_VALUE_BYTES * 2 {
            return Err(NativeAuthError::InvalidSecret);
        }
        let decoded = URL_SAFE_NO_PAD
            .decode(encoded)
            .map_err(|_| NativeAuthError::InvalidSecret)?;
        Self::new(decoded)
    }

    fn expose(&self) -> &[u8] {
        &self.0
    }
}

impl Drop for InstallSecret {
    fn drop(&mut self) {
        self.0.fill(0);
    }
}

#[derive(Debug, Error, PartialEq, Eq)]
pub enum NativeAuthError {
    #[error("native authentication secret is invalid")]
    InvalidSecret,
    #[error("native authentication value is invalid")]
    InvalidValue,
    #[error("native authentication proof failed")]
    VerificationFailed,
    #[error("operating-system randomness is unavailable")]
    RandomnessUnavailable,
}

pub struct NativeAuthBinding<'a> {
    pub challenge_id: &'a str,
    pub challenge: &'a str,
    pub client_nonce: &'a str,
    pub extension_origin: &'a str,
    pub adapter_id: &'a str,
    pub adapter_version: &'a str,
}

pub fn random_native_auth_value() -> Result<String, NativeAuthError> {
    let mut value = [0_u8; NATIVE_NONCE_BYTES];
    getrandom::fill(&mut value).map_err(|_| NativeAuthError::RandomnessUnavailable)?;
    Ok(URL_SAFE_NO_PAD.encode(value))
}

pub fn validate_native_auth_nonce(encoded: &str) -> Result<(), NativeAuthError> {
    if encoded.is_empty() || encoded.len() > MAX_NATIVE_AUTH_VALUE_BYTES {
        return Err(NativeAuthError::InvalidValue);
    }
    let decoded = URL_SAFE_NO_PAD
        .decode(encoded)
        .map_err(|_| NativeAuthError::InvalidValue)?;
    if decoded.len() != NATIVE_NONCE_BYTES {
        return Err(NativeAuthError::InvalidValue);
    }
    Ok(())
}

pub fn create_native_client_proof(
    secret: &InstallSecret,
    binding: &NativeAuthBinding<'_>,
) -> Result<String, NativeAuthError> {
    create_native_auth_proof(secret, binding, NATIVE_AUTH_CLIENT_ROLE)
}

pub fn verify_native_client_proof(
    secret: &InstallSecret,
    binding: &NativeAuthBinding<'_>,
    encoded_proof: &str,
) -> Result<(), NativeAuthError> {
    verify_native_auth_proof(secret, binding, encoded_proof, NATIVE_AUTH_CLIENT_ROLE)
}

pub fn create_native_server_proof(
    secret: &InstallSecret,
    binding: &NativeAuthBinding<'_>,
) -> Result<String, NativeAuthError> {
    create_native_auth_proof(secret, binding, NATIVE_AUTH_SERVER_ROLE)
}

pub fn verify_native_server_proof(
    secret: &InstallSecret,
    binding: &NativeAuthBinding<'_>,
    encoded_proof: &str,
) -> Result<(), NativeAuthError> {
    verify_native_auth_proof(secret, binding, encoded_proof, NATIVE_AUTH_SERVER_ROLE)
}

fn create_native_auth_proof(
    secret: &InstallSecret,
    binding: &NativeAuthBinding<'_>,
    role: &[u8],
) -> Result<String, NativeAuthError> {
    validate_native_auth_binding(binding)?;
    let mut mac =
        HmacSha256::new_from_slice(secret.expose()).map_err(|_| NativeAuthError::InvalidSecret)?;
    update_native_auth_mac(&mut mac, binding, role);
    Ok(URL_SAFE_NO_PAD.encode(mac.finalize().into_bytes()))
}

fn verify_native_auth_proof(
    secret: &InstallSecret,
    binding: &NativeAuthBinding<'_>,
    encoded_proof: &str,
    role: &[u8],
) -> Result<(), NativeAuthError> {
    validate_native_auth_binding(binding)?;
    if encoded_proof.is_empty() || encoded_proof.len() > MAX_NATIVE_AUTH_VALUE_BYTES {
        return Err(NativeAuthError::InvalidValue);
    }
    let proof = URL_SAFE_NO_PAD
        .decode(encoded_proof)
        .map_err(|_| NativeAuthError::InvalidValue)?;
    let mut mac =
        HmacSha256::new_from_slice(secret.expose()).map_err(|_| NativeAuthError::InvalidSecret)?;
    update_native_auth_mac(&mut mac, binding, role);
    // `verify_slice` performs constant-time comparison for a correctly sized tag.
    mac.verify_slice(&proof)
        .map_err(|_| NativeAuthError::VerificationFailed)
}

fn validate_native_auth_binding(binding: &NativeAuthBinding<'_>) -> Result<(), NativeAuthError> {
    for value in [
        binding.challenge_id,
        binding.challenge,
        binding.client_nonce,
        binding.extension_origin,
        binding.adapter_id,
        binding.adapter_version,
    ] {
        if value.is_empty() || value.len() > MAX_NATIVE_AUTH_VALUE_BYTES {
            return Err(NativeAuthError::InvalidValue);
        }
    }

    for nonce in [
        binding.challenge_id,
        binding.challenge,
        binding.client_nonce,
    ] {
        validate_native_auth_nonce(nonce)?;
    }
    Ok(())
}

fn update_native_auth_mac(mac: &mut HmacSha256, binding: &NativeAuthBinding<'_>, role: &[u8]) {
    for value in [
        NATIVE_AUTH_DOMAIN,
        role,
        binding.challenge_id.as_bytes(),
        binding.challenge.as_bytes(),
        binding.client_nonce.as_bytes(),
        binding.extension_origin.as_bytes(),
        binding.adapter_id.as_bytes(),
        binding.adapter_version.as_bytes(),
    ] {
        mac.update(&(value.len() as u32).to_be_bytes());
        mac.update(value);
    }
}

#[derive(Debug, Error, PartialEq, Eq)]
pub enum ForwardError {
    #[error("persistent core is unavailable")]
    Unavailable,
    #[error("persistent core rejected the transient input")]
    Rejected,
}

/// Narrow seam implemented later by authenticated, user-scoped IPC to the
/// single persistent core writer. Native messaging must not write storage itself.
pub trait PersistentCoreForwarder {
    fn forward(&mut self, input: PromptInput) -> Result<ProcessOutcome, ForwardError>;
}

pub fn ephemeral_install_secret() -> Result<[u8; 32], ProcessError> {
    let mut secret = [0_u8; 32];
    getrandom::fill(&mut secret).map_err(|_| ProcessError::RandomnessUnavailable)?;
    Ok(secret)
}

pub trait ReadinessScorer: Send + Sync {
    fn score(&self, prompt: &str) -> ReadinessScore;
}

/// Opaque, keyed identity of every adapter-controlled input field. It allows
/// the encrypted store to distinguish an exact retry from same-ID mutation
/// across process restarts without retaining prompt or session content.
pub struct TransientInputIdentity([u8; 32]);

impl TransientInputIdentity {
    pub fn database_bytes(&self) -> &[u8; 32] {
        &self.0
    }
}

impl Drop for TransientInputIdentity {
    fn drop(&mut self) {
        self.0.fill(0);
    }
}

pub trait CoreClock: Send + Sync {
    fn now_unix_millis(&self) -> Result<u64, CoreEvaluationError>;
}

#[derive(Debug, Default)]
pub struct SystemCoreClock;

impl CoreClock for SystemCoreClock {
    fn now_unix_millis(&self) -> Result<u64, CoreEvaluationError> {
        let millis = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_err(|_| CoreEvaluationError::ClockUnavailable)?
            .as_millis();
        u64::try_from(millis).map_err(|_| CoreEvaluationError::ClockUnavailable)
    }
}

pub trait CorePlatformProvider: Send + Sync {
    fn event_context(
        &self,
        task_profile: TaskProfileV1,
        task_class: TaskClassV1,
    ) -> Result<EventContextV1, CoreEvaluationError>;
}

#[derive(Debug, Default)]
pub struct CurrentPlatform;

impl CorePlatformProvider for CurrentPlatform {
    fn event_context(
        &self,
        task_profile: TaskProfileV1,
        task_class: TaskClassV1,
    ) -> Result<EventContextV1, CoreEvaluationError> {
        #[cfg(target_os = "macos")]
        let os_family = OsFamilyV1::Macos;
        #[cfg(target_os = "windows")]
        let os_family = OsFamilyV1::Windows;
        #[cfg(target_os = "linux")]
        let os_family = OsFamilyV1::Linux;
        #[cfg(not(any(target_os = "macos", target_os = "windows", target_os = "linux")))]
        return Err(CoreEvaluationError::UnsupportedPlatform);

        #[cfg(target_arch = "x86_64")]
        let architecture = ArchitectureV1::X86_64;
        #[cfg(target_arch = "aarch64")]
        let architecture = ArchitectureV1::Arm64;
        #[cfg(not(any(target_arch = "x86_64", target_arch = "aarch64")))]
        let architecture = ArchitectureV1::Unknown;

        Ok(EventContextV1 {
            task_profile,
            task_class,
            session_context: SessionContextV1::CurrentPromptOnly,
            os_family,
            architecture,
        })
    }
}

pub struct AuthoritativeScoreV1 {
    pub task_profile: TaskProfileV1,
    pub task_class: TaskClassV1,
    pub readiness: ReadinessV1,
    pub reason_ids: Vec<String>,
}

pub trait AuthoritativePromptScorerV1: Send + Sync {
    fn score(&self, prompt: &str) -> AuthoritativeScoreV1;
}

/// Deterministic, offline baseline. This is authoritative for the new local
/// pipeline, but deliberately versioned as a prototype until cross-runtime
/// golden-corpus parity is established.
#[derive(Debug, Default)]
pub struct OfflineRulesScorerV1;

impl AuthoritativePromptScorerV1 for OfflineRulesScorerV1 {
    fn score(&self, prompt: &str) -> AuthoritativeScoreV1 {
        let lower = Zeroizing::new(prompt.to_lowercase());
        let has_objective = contains_any(
            &lower,
            &[
                "build",
                "create",
                "implement",
                "fix",
                "review",
                "explain",
                "analyze",
            ],
        );
        let has_context = contains_any(
            &lower,
            &[
                "because", "current", "existing", "context", "using", "given",
            ],
        );
        let has_constraint = contains_any(
            &lower,
            &["must", "do not", "avoid", "only", "without", "limit"],
        );
        let has_verification = contains_any(
            &lower,
            &["test", "verify", "acceptance", "passes", "done", "validate"],
        );
        let has_output = contains_any(
            &lower,
            &["return", "format", "file", "table", "summary", "output"],
        );
        let has_iteration = contains_any(
            &lower,
            &[
                "previous", "continue", "existing", "keep", "change", "iterate",
            ],
        );
        let is_debugging = contains_any(
            &lower,
            &[
                "fix",
                "debug",
                "bug",
                "error",
                "failing",
                "failure",
                "regression",
            ],
        );

        let dimensions = [
            if has_objective { 84 } else { 34 },
            if has_context { 78 } else { 38 },
            if has_constraint { 82 } else { 40 },
            if has_verification { 86 } else { 34 },
            if has_output { 78 } else { 40 },
            if has_iteration { 76 } else { 44 },
        ];
        let overall = (dimensions
            .iter()
            .map(|value| u16::from(*value))
            .sum::<u16>()
            / dimensions.len() as u16) as u8;

        let mut reasons = Vec::new();
        add_gap(!has_objective, "readiness.objective.missing", &mut reasons);
        add_gap(!has_context, "readiness.context.missing", &mut reasons);
        add_gap(
            !has_constraint,
            "readiness.constraints.missing",
            &mut reasons,
        );
        add_gap(
            !has_verification,
            "readiness.verification.missing",
            &mut reasons,
        );
        add_gap(!has_output, "readiness.output.missing", &mut reasons);
        add_gap(!has_iteration, "readiness.iteration.missing", &mut reasons);
        if prompt.len() > 2_048 {
            add_gap(true, "readiness.efficiency.verbose", &mut reasons);
        }
        if lower.matches(" and ").count() >= 3 {
            add_gap(true, "readiness.decomposition.multiple_tasks", &mut reasons);
        }
        if reasons.is_empty() {
            reasons.push("readiness.ready".to_owned());
        }

        AuthoritativeScoreV1 {
            task_profile: TaskProfileV1::Build,
            task_class: if is_debugging {
                TaskClassV1::Debugging
            } else {
                TaskClassV1::Implementation
            },
            readiness: ReadinessV1 {
                overall,
                objective_clarity: dimensions[0],
                context_sufficiency: dimensions[1],
                constraints_authority: dimensions[2],
                acceptance_verification: dimensions[3],
                output_expectation: dimensions[4],
                iteration_leverage: dimensions[5],
                confidence: 70,
            },
            reason_ids: reasons,
        }
    }
}

fn contains_any(value: &str, needles: &[&str]) -> bool {
    needles.iter().any(|needle| value.contains(needle))
}

fn add_gap(missing: bool, reason: &str, reasons: &mut Vec<String>) {
    if missing {
        reasons.push(reason.to_owned());
    }
}

pub struct CoreEvaluationV1 {
    event: PromptEvaluatedEventV1,
    coaching: CoachingResultV1,
    input_identity: TransientInputIdentity,
}

impl CoreEvaluationV1 {
    pub fn event(&self) -> &PromptEvaluatedEventV1 {
        &self.event
    }

    pub fn coaching(&self) -> &CoachingResultV1 {
        &self.coaching
    }

    pub fn input_identity(&self) -> &TransientInputIdentity {
        &self.input_identity
    }

    pub fn into_parts(
        self,
    ) -> (
        PromptEvaluatedEventV1,
        CoachingResultV1,
        TransientInputIdentity,
    ) {
        (self.event, self.coaching, self.input_identity)
    }
}

#[derive(Debug, Error, PartialEq, Eq)]
pub enum CoreEvaluationError {
    #[error(transparent)]
    Contract(#[from] ContractError),
    #[error(transparent)]
    EventContract(#[from] EventValidationError),
    #[error(transparent)]
    CanonicalAes(#[from] CanonicalAesScoreError),
    #[error("install secret is invalid")]
    InvalidInstallSecret,
    #[error("core clock is unavailable")]
    ClockUnavailable,
    #[error("current platform is unsupported")]
    UnsupportedPlatform,
}

pub struct CorePromptEvaluatorV1<S, C, P> {
    scorer: S,
    clock: C,
    platform: P,
    install_secret: Vec<u8>,
}

impl<S, C, P> Drop for CorePromptEvaluatorV1<S, C, P> {
    fn drop(&mut self) {
        self.install_secret.fill(0);
    }
}

impl<S, C, P> CorePromptEvaluatorV1<S, C, P>
where
    S: AuthoritativePromptScorerV1,
    C: CoreClock,
    P: CorePlatformProvider,
{
    pub fn new(
        scorer: S,
        clock: C,
        platform: P,
        install_secret: impl AsRef<[u8]>,
    ) -> Result<Self, CoreEvaluationError> {
        let secret = install_secret.as_ref();
        if secret.len() < 32 {
            return Err(CoreEvaluationError::InvalidInstallSecret);
        }
        Ok(Self {
            scorer,
            clock,
            platform,
            install_secret: secret.to_vec(),
        })
    }

    pub fn evaluate(&self, input: &PromptInput) -> Result<CoreEvaluationV1, CoreEvaluationError> {
        input.validate()?;
        let input_identity = transient_input_identity(&self.install_secret, input)?;
        let session_ref = input
            .session_ref
            .as_deref()
            .map(|value| pseudonymize_core(&self.install_secret, &input.source.adapter_id, value))
            .transpose()?;
        let decision = self.scorer.score(&input.prompt);
        if decision
            .reason_ids
            .iter()
            .any(|reason| !is_core_reason_id(reason))
        {
            return Err(CoreEvaluationError::EventContract(
                EventValidationError::InvalidValue,
            ));
        }
        let coaching = content_free_coaching(decision.readiness.overall, &decision.reason_ids)?;
        let context = self
            .platform
            .event_context(decision.task_profile, decision.task_class)?;
        let source = convert_source(&input.source)?;
        let payload = PromptEvaluatedPayloadV1 {
            length_bucket: MeasurementBucketV1::from_count(input.prompt.len()),
            token_bucket: MeasurementBucketV1::from_count(estimated_tokens(&input.prompt)),
            readiness: Some(decision.readiness),
            canonical_aes: None,
            engine_version: OFFLINE_ENGINE_VERSION_V1.to_owned(),
            rubric_version: OFFLINE_RUBRIC_VERSION_V1.to_owned(),
            policy_version: OFFLINE_POLICY_VERSION_V1.to_owned(),
            fired_rule_ids: decision.reason_ids,
            model: None,
        };
        let event = UnrecordedPromptEvaluatedV1::new(
            input.event_id.clone(),
            EventOccurredAt::from_unix_millis(input.occurred_at_ms)?,
            session_ref,
            source,
            context,
            payload,
        )?
        .record(CoreRecordedAt::from_unix_millis(
            self.clock.now_unix_millis()?,
        )?)?;

        Ok(CoreEvaluationV1 {
            event,
            coaching,
            input_identity,
        })
    }
}

/// Core-owned canonical AES evaluator used by authenticated hook roles. It
/// persists the scorer's exact dimension names and never projects them onto the
/// unrelated legacy readiness rubric.
pub struct CoreCanonicalAesEvaluatorV1<C, P> {
    clock: C,
    platform: P,
    install_secret: Vec<u8>,
}

impl<C, P> Drop for CoreCanonicalAesEvaluatorV1<C, P> {
    fn drop(&mut self) {
        self.install_secret.fill(0);
    }
}

impl<C, P> CoreCanonicalAesEvaluatorV1<C, P>
where
    C: CoreClock,
    P: CorePlatformProvider,
{
    pub fn new(
        clock: C,
        platform: P,
        install_secret: impl AsRef<[u8]>,
    ) -> Result<Self, CoreEvaluationError> {
        let secret = install_secret.as_ref();
        if secret.len() < 32 {
            return Err(CoreEvaluationError::InvalidInstallSecret);
        }
        Ok(Self {
            clock,
            platform,
            install_secret: secret.to_vec(),
        })
    }

    pub fn evaluate(&self, input: &PromptInput) -> Result<CoreEvaluationV1, CoreEvaluationError> {
        input.validate()?;
        let input_identity = transient_input_identity(&self.install_secret, input)?;
        let session_ref = input
            .session_ref
            .as_deref()
            .map(|value| pseudonymize_core(&self.install_secret, &input.source.adapter_id, value))
            .transpose()?;
        let score = CanonicalAesScorerV1.score(&input.prompt)?;
        let coaching = CoachingResultV1::new(
            score.overall,
            Vec::new(),
            vec![score.recommendation_template_id.to_owned()],
        )?;
        let context = self
            .platform
            .event_context(TaskProfileV1::Unknown, TaskClassV1::Unknown)?;
        let payload = PromptEvaluatedPayloadV1 {
            length_bucket: MeasurementBucketV1::from_count(input.prompt.len()),
            token_bucket: MeasurementBucketV1::from_count(estimated_tokens(&input.prompt)),
            readiness: None,
            canonical_aes: Some(CanonicalAesV1 {
                overall: score.overall,
                specificity: score.dimensions.specificity,
                context_engineering: score.dimensions.context_engineering,
                task_decomposition: score.dimensions.task_decomposition,
                iteration_quality: score.dimensions.iteration_quality,
                token_efficiency: score.dimensions.token_efficiency,
                output_specification: score.dimensions.output_specification,
                recommendation_template_id: score.recommendation_template_id.to_owned(),
            }),
            engine_version: CANONICAL_AES_ENGINE_VERSION_V1.to_owned(),
            rubric_version: CANONICAL_AES_RUBRIC_VERSION_V1.to_owned(),
            policy_version: OFFLINE_POLICY_VERSION_V1.to_owned(),
            fired_rule_ids: Vec::new(),
            model: None,
        };
        let event = UnrecordedPromptEvaluatedV1::new(
            input.event_id.clone(),
            EventOccurredAt::from_unix_millis(input.occurred_at_ms)?,
            session_ref,
            convert_source(&input.source)?,
            context,
            payload,
        )?
        .record(CoreRecordedAt::from_unix_millis(
            self.clock.now_unix_millis()?,
        )?)?;

        Ok(CoreEvaluationV1 {
            event,
            coaching,
            input_identity,
        })
    }
}

pub fn content_free_coaching(
    overall: u8,
    reason_ids: &[String],
) -> Result<CoachingResultV1, EventValidationError> {
    if reason_ids.iter().any(|reason| !is_core_reason_id(reason)) {
        return Err(EventValidationError::InvalidValue);
    }
    let mut recommendation_template_ids = Vec::new();
    for reason in reason_ids {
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
            && !recommendation_template_ids
                .iter()
                .any(|value| value == recommendation)
        {
            recommendation_template_ids.push(recommendation.to_owned());
        }
    }
    CoachingResultV1::new(overall, reason_ids.to_vec(), recommendation_template_ids)
}

pub fn content_free_coaching_for_event(
    event: &PromptEvaluatedEventV1,
) -> Result<CoachingResultV1, EventValidationError> {
    event.content_free_coaching()
}

fn estimated_tokens(prompt: &str) -> usize {
    prompt.chars().count().div_ceil(4).max(1)
}

fn is_core_reason_id(value: &str) -> bool {
    matches!(
        value,
        "readiness.objective.missing"
            | "readiness.context.missing"
            | "readiness.constraints.missing"
            | "readiness.verification.missing"
            | "readiness.output.missing"
            | "readiness.iteration.missing"
            | "readiness.efficiency.verbose"
            | "readiness.decomposition.multiple_tasks"
            | "readiness.ready"
    )
}

fn convert_source(
    source: &measurably_contracts::SourceContext,
) -> Result<EventSourceV1, CoreEvaluationError> {
    let source_version_bucket = source
        .adapter_version
        .split('.')
        .take(2)
        .collect::<Vec<_>>()
        .join(".");
    Ok(EventSourceV1 {
        family: match source.family {
            SourceFamily::Measurably => SourceFamilyV1::Measurably,
            SourceFamily::Codex => SourceFamilyV1::Codex,
            SourceFamily::Claude => SourceFamilyV1::Claude,
            SourceFamily::Chatgpt => SourceFamilyV1::Chatgpt,
            SourceFamily::Gemini => SourceFamilyV1::Gemini,
            SourceFamily::Grok => SourceFamilyV1::Grok,
            SourceFamily::Deepseek => SourceFamilyV1::Deepseek,
            SourceFamily::Perplexity => SourceFamilyV1::Perplexity,
            SourceFamily::Copilot => SourceFamilyV1::Copilot,
            SourceFamily::Browser | SourceFamily::OtherVersioned => SourceFamilyV1::OtherVersioned,
        },
        surface: match source.surface {
            SourceSurface::Cli => SourceSurfaceV1::Cli,
            SourceSurface::Desktop => SourceSurfaceV1::Desktop,
            SourceSurface::Browser => SourceSurfaceV1::Browser,
            SourceSurface::TerminalHost => SourceSurfaceV1::TerminalHost,
            SourceSurface::ExplicitEditor => SourceSurfaceV1::ExplicitEditor,
            SourceSurface::Import => SourceSurfaceV1::Import,
        },
        adapter_id: source.adapter_id.clone(),
        adapter_version: source.adapter_version.clone(),
        capture_method: match source.capture_method {
            CaptureMethod::OfficialHook => CaptureMethodV1::OfficialHook,
            CaptureMethod::BrowserExtension => CaptureMethodV1::BrowserExtension,
            CaptureMethod::NativeAccessibility => CaptureMethodV1::NativeAccessibility,
            CaptureMethod::ExplicitEditor => CaptureMethodV1::ExplicitEditor,
            CaptureMethod::CliExplicit => CaptureMethodV1::CliExplicit,
            CaptureMethod::Import => CaptureMethodV1::Import,
        },
        source_version_bucket,
    })
}

fn transient_input_identity(
    secret: &[u8],
    input: &PromptInput,
) -> Result<TransientInputIdentity, CoreEvaluationError> {
    let mut mac = HmacSha256::new_from_slice(secret)
        .map_err(|_| CoreEvaluationError::InvalidInstallSecret)?;
    mac.update(b"measurably.transient-input.v1");
    // For official hooks, `occurred_at_ms` is first-observation metadata rather
    // than semantic event identity: neither provider supplies a durable event
    // time for a lost-response retry. The first persisted hook event owns it.
    for field in [
        input.protocol_version.as_bytes(),
        input.event_id.as_bytes(),
        source_family_label(&input.source.family),
        source_surface_label(&input.source.surface),
        input.source.adapter_id.as_bytes(),
        input.source.adapter_version.as_bytes(),
        capture_method_label(&input.source.capture_method),
        input.session_ref.as_deref().unwrap_or_default().as_bytes(),
        input.prompt.as_bytes(),
    ] {
        mac.update(&(field.len() as u64).to_be_bytes());
        mac.update(field);
    }
    // Other capture methods can replay their source occurrence time, so retain
    // the stricter identity contract for those callers.
    if input.source.capture_method != CaptureMethod::OfficialHook {
        mac.update(b"source-occurred-at-ms");
        mac.update(&input.occurred_at_ms.to_be_bytes());
    }
    Ok(TransientInputIdentity(mac.finalize().into_bytes().into()))
}

fn source_family_label(value: &SourceFamily) -> &'static [u8] {
    match value {
        SourceFamily::Measurably => b"measurably",
        SourceFamily::Codex => b"codex",
        SourceFamily::Claude => b"claude",
        SourceFamily::Chatgpt => b"chatgpt",
        SourceFamily::Gemini => b"gemini",
        SourceFamily::Grok => b"grok",
        SourceFamily::Deepseek => b"deepseek",
        SourceFamily::Perplexity => b"perplexity",
        SourceFamily::Copilot => b"copilot",
        SourceFamily::Browser => b"browser",
        SourceFamily::OtherVersioned => b"other_versioned",
    }
}

fn source_surface_label(value: &SourceSurface) -> &'static [u8] {
    match value {
        SourceSurface::Cli => b"cli",
        SourceSurface::Desktop => b"desktop",
        SourceSurface::Browser => b"browser",
        SourceSurface::TerminalHost => b"terminal_host",
        SourceSurface::ExplicitEditor => b"explicit_editor",
        SourceSurface::Import => b"import",
    }
}

fn capture_method_label(value: &CaptureMethod) -> &'static [u8] {
    match value {
        CaptureMethod::OfficialHook => b"official_hook",
        CaptureMethod::BrowserExtension => b"browser_extension",
        CaptureMethod::NativeAccessibility => b"native_accessibility",
        CaptureMethod::ExplicitEditor => b"explicit_editor",
        CaptureMethod::CliExplicit => b"cli_explicit",
        CaptureMethod::Import => b"import",
    }
}

fn pseudonymize_core(
    secret: &[u8],
    namespace: &str,
    value: &str,
) -> Result<String, CoreEvaluationError> {
    let mut mac = HmacSha256::new_from_slice(secret)
        .map_err(|_| CoreEvaluationError::InvalidInstallSecret)?;
    mac.update(b"measurably.session-ref.v1");
    for field in [namespace.as_bytes(), value.as_bytes()] {
        mac.update(&(field.len() as u64).to_be_bytes());
        mac.update(field);
    }
    Ok(URL_SAFE_NO_PAD.encode(mac.finalize().into_bytes()))
}

/// Phase 0 placeholder used to exercise cross-platform contracts. It is not the
/// production scorer and must not replace the existing TypeScript engine until
/// a checked-in golden corpus proves parity.
#[derive(Debug, Default)]
pub struct PrototypeRulesScorer;

impl ReadinessScorer for PrototypeRulesScorer {
    fn score(&self, prompt: &str) -> ReadinessScore {
        let lower = Zeroizing::new(prompt.to_lowercase());
        let has_objective = ["build", "create", "implement", "fix", "review", "explain"]
            .iter()
            .any(|word| lower.contains(word));
        let has_context = ["because", "current", "existing", "context", "using"]
            .iter()
            .any(|word| lower.contains(word));
        let has_constraint = ["must", "do not", "avoid", "only", "without"]
            .iter()
            .any(|word| lower.contains(word));
        let has_verification = ["test", "verify", "acceptance", "passes", "done"]
            .iter()
            .any(|word| lower.contains(word));
        let has_output = ["return", "format", "file", "table", "summary"]
            .iter()
            .any(|word| lower.contains(word));
        let has_iteration = ["previous", "continue", "existing", "keep", "change"]
            .iter()
            .any(|word| lower.contains(word));

        let dimensions = DimensionScores {
            objective_clarity: if has_objective { 80 } else { 35 },
            context_sufficiency: if has_context { 75 } else { 40 },
            constraints_and_authority: if has_constraint { 80 } else { 40 },
            acceptance_and_verification: if has_verification { 85 } else { 35 },
            output_expectation: if has_output { 75 } else { 40 },
            iteration_leverage: if has_iteration { 75 } else { 50 },
        };
        let values = [
            dimensions.objective_clarity,
            dimensions.context_sufficiency,
            dimensions.constraints_and_authority,
            dimensions.acceptance_and_verification,
            dimensions.output_expectation,
            dimensions.iteration_leverage,
        ];
        let overall =
            values.iter().map(|value| u16::from(*value)).sum::<u16>() / values.len() as u16;

        ReadinessScore {
            overall: overall as u8,
            dimensions,
            confidence: 50,
            engine_version: PROTOTYPE_ENGINE_VERSION.to_owned(),
            rubric_version: RUBRIC_VERSION.to_owned(),
            reason_ids: vec!["phase0.prototype_not_for_product_use".to_owned()],
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum LocalModelTier {
    Rules,
    Embedded,
    OsNative,
    ExternalLocal,
    AdvancedLocal,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum LocalModelJobKind {
    TaskClassify,
    ReadinessRerank,
    CorrectiveTurnClassify,
    MinimalPatchGenerate,
    PlaybookCandidateGenerate,
    WeeklyInsightRank,
    PromptRewrite,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum ModelInputPolicy {
    CurrentPromptOnly,
    BoundedLiveSession,
    DerivedEventsOnly,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ModelNetworkBoundary {
    Offline,
    LoopbackOnly,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LocalModelCapabilities {
    pub backend_id: String,
    pub tier: LocalModelTier,
    pub supported_jobs: Vec<LocalModelJobKind>,
    pub supported_input_policies: Vec<ModelInputPolicy>,
    pub structured_output: bool,
    pub max_context_bytes: usize,
    pub runs_without_network: bool,
    pub network_boundary: ModelNetworkBoundary,
    pub enabled: bool,
    pub trusted: bool,
    pub healthy: bool,
    /// Higher values are preferred after an eligible pinned backend.
    pub local_priority: u8,
}

impl LocalModelCapabilities {
    fn is_eligible(&self, request: &ModelSelectionRequest<'_>) -> bool {
        let boundary_is_local = match self.tier {
            LocalModelTier::ExternalLocal => {
                self.network_boundary == ModelNetworkBoundary::LoopbackOnly
            }
            _ => {
                self.network_boundary == ModelNetworkBoundary::Offline && self.runs_without_network
            }
        };

        self.enabled
            && self.trusted
            && self.healthy
            && self.structured_output
            && self.max_context_bytes >= request.content_bytes
            && request.allowed_tiers.contains(&self.tier)
            && self.supported_jobs.contains(&request.job)
            && self
                .supported_input_policies
                .contains(&request.input_policy)
            && boundary_is_local
    }
}

pub struct ModelSelectionRequest<'a> {
    pub job: LocalModelJobKind,
    pub input_policy: ModelInputPolicy,
    pub content_bytes: usize,
    pub allowed_tiers: &'a [LocalModelTier],
    pub pinned_backend_id: Option<&'a str>,
}

/// Selects an already-installed local capability. This function performs no
/// discovery, download, provider connection, health probe, or prompt transfer.
/// An unavailable local candidate is never replaced by a cloud backend.
pub fn select_local_model<'a>(
    candidates: &'a [LocalModelCapabilities],
    request: &ModelSelectionRequest<'_>,
) -> Result<&'a LocalModelCapabilities, ModelError> {
    if let Some(pinned) = request.pinned_backend_id
        && let Some(candidate) = candidates
            .iter()
            .find(|candidate| candidate.backend_id == pinned && candidate.is_eligible(request))
    {
        return Ok(candidate);
    }

    candidates
        .iter()
        .filter(|candidate| candidate.is_eligible(request))
        .max_by(|left, right| {
            left.local_priority
                .cmp(&right.local_priority)
                // Stable tie-break: lexicographically smaller backend ID wins.
                .then_with(|| right.backend_id.cmp(&left.backend_id))
        })
        .ok_or(ModelError::Unavailable)
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SuggestedPatch {
    pub text: String,
    pub rationale_id: String,
}

pub trait LocalModelBackend: Send + Sync {
    fn capabilities(&self) -> LocalModelCapabilities;
    fn suggest_patch(&self, prompt: &str) -> Result<Option<SuggestedPatch>, ModelError>;
}

#[derive(Debug, Default)]
pub struct RulesOnlyBackend;

impl LocalModelBackend for RulesOnlyBackend {
    fn capabilities(&self) -> LocalModelCapabilities {
        LocalModelCapabilities {
            backend_id: "rules-only".to_owned(),
            tier: LocalModelTier::Rules,
            supported_jobs: vec![
                LocalModelJobKind::TaskClassify,
                LocalModelJobKind::ReadinessRerank,
                LocalModelJobKind::CorrectiveTurnClassify,
                LocalModelJobKind::WeeklyInsightRank,
            ],
            supported_input_policies: vec![
                ModelInputPolicy::CurrentPromptOnly,
                ModelInputPolicy::DerivedEventsOnly,
            ],
            structured_output: true,
            max_context_bytes: measurably_contracts::MAX_PROMPT_BYTES,
            runs_without_network: true,
            network_boundary: ModelNetworkBoundary::Offline,
            enabled: true,
            trusted: true,
            healthy: true,
            local_priority: 0,
        }
    }

    fn suggest_patch(&self, _prompt: &str) -> Result<Option<SuggestedPatch>, ModelError> {
        Ok(None)
    }
}

#[derive(Debug, Error, PartialEq, Eq)]
pub enum ModelError {
    #[error("local model is unavailable")]
    Unavailable,
    #[error("local model response violated the contract")]
    InvalidResponse,
}

#[derive(Debug, PartialEq, Eq)]
pub enum ProcessOutcome {
    Accepted(Box<DerivedInteraction>),
    Duplicate,
}

#[derive(Debug, Error)]
pub enum ProcessError {
    #[error(transparent)]
    Contract(#[from] ContractError),
    #[error("install secret is invalid")]
    InvalidInstallSecret,
    #[error("operating-system randomness is unavailable")]
    RandomnessUnavailable,
    #[error("event id was reused for different transient content")]
    IdempotencyConflict,
}

pub struct PromptProcessor<S> {
    scorer: S,
    install_secret: Vec<u8>,
    seen_event_ids: HashMap<String, [u8; 32]>,
}

impl<S: ReadinessScorer> PromptProcessor<S> {
    pub fn new(scorer: S, install_secret: impl AsRef<[u8]>) -> Result<Self, ProcessError> {
        let secret = install_secret.as_ref();
        if secret.len() < 32 {
            return Err(ProcessError::InvalidInstallSecret);
        }
        Ok(Self {
            scorer,
            install_secret: secret.to_vec(),
            seen_event_ids: HashMap::new(),
        })
    }

    pub fn process(&mut self, input: PromptInput) -> Result<ProcessOutcome, ProcessError> {
        input.validate()?;
        let content_mac = pseudonym_bytes(&self.install_secret, b"content", &input.prompt)?;
        if let Some(previous_mac) = self.seen_event_ids.get(&input.event_id) {
            return if previous_mac == &content_mac {
                Ok(ProcessOutcome::Duplicate)
            } else {
                Err(ProcessError::IdempotencyConflict)
            };
        }

        let readiness = self.scorer.score(&input.prompt);
        readiness.dimensions.validate()?;
        if readiness.overall > 100 || readiness.confidence > 100 {
            return Err(ProcessError::Contract(ContractError::InvalidScore(
                readiness.overall.max(readiness.confidence),
            )));
        }

        let session_key = input
            .session_ref
            .as_deref()
            .map(|value| pseudonymize(&self.install_secret, &input.source.adapter_id, value))
            .transpose()?;
        let derived = DerivedInteraction {
            protocol_version: TRANSIENT_PROTOCOL_VERSION.to_owned(),
            event_id: input.event_id.clone(),
            occurred_at_ms: input.occurred_at_ms,
            source: input.source.clone(),
            session_key,
            prompt_length_bucket: PromptLengthBucket::from_bytes(input.prompt.len()),
            readiness,
            model: ModelProvenance {
                backend: "rules-only".to_owned(),
                model_id: None,
                model_revision: None,
                prompt_template_version: None,
            },
        };
        self.seen_event_ids
            .insert(input.event_id.clone(), content_mac);
        Ok(ProcessOutcome::Accepted(Box::new(derived)))
    }
}

fn pseudonymize(secret: &[u8], namespace: &str, value: &str) -> Result<String, ProcessError> {
    let digest = pseudonym_bytes(secret, namespace.as_bytes(), value)?;
    Ok(URL_SAFE_NO_PAD.encode(digest))
}

fn pseudonym_bytes(secret: &[u8], namespace: &[u8], value: &str) -> Result<[u8; 32], ProcessError> {
    let mut mac =
        HmacSha256::new_from_slice(secret).map_err(|_| ProcessError::InvalidInstallSecret)?;
    mac.update(namespace);
    mac.update(&[0]);
    mac.update(value.as_bytes());
    Ok(mac.finalize().into_bytes().into())
}

#[cfg(test)]
mod tests {
    use super::*;
    use measurably_contracts::{ArchitectureV1, OsFamilyV1, PromptInput};

    struct FixedClock(u64);

    impl CoreClock for FixedClock {
        fn now_unix_millis(&self) -> Result<u64, CoreEvaluationError> {
            Ok(self.0)
        }
    }

    struct FixedPlatform;

    impl CorePlatformProvider for FixedPlatform {
        fn event_context(
            &self,
            task_profile: TaskProfileV1,
            task_class: TaskClassV1,
        ) -> Result<EventContextV1, CoreEvaluationError> {
            Ok(EventContextV1 {
                task_profile,
                task_class,
                session_context: SessionContextV1::CurrentPromptOnly,
                os_family: OsFamilyV1::Linux,
                architecture: ArchitectureV1::Arm64,
            })
        }
    }

    fn input(event_id: &str, prompt: &str) -> PromptInput {
        serde_json::from_value(serde_json::json!({
            "protocol_version": "phase0.transient.1",
            "event_id": event_id,
            "occurred_at_ms": 1_700_000_000_000_u64,
            "source": {
                "family": "codex",
                "surface": "cli",
                "adapter_id": "dev.measurably.codex-hook",
                "adapter_version": "0.1.0",
                "capture_method": "official_hook"
            },
            "session_ref": "private-source-session",
            "prompt": prompt
        }))
        .unwrap()
    }

    #[test]
    fn derived_json_contains_no_prompt_or_source_session() {
        let mut processor = PromptProcessor::new(PrototypeRulesScorer, [7_u8; 32]).unwrap();
        let ProcessOutcome::Accepted(event) = processor
            .process(input(
                "11111111-1111-4111-8111-111111111111",
                "Implement this and verify tests pass",
            ))
            .unwrap()
        else {
            panic!("expected accepted event")
        };
        let json = serde_json::to_string(&event).unwrap();
        assert!(!json.contains("Implement this"));
        assert!(!json.contains("private-source-session"));
        assert!(json.contains("phase0-rust-prototype"));
        assert!(json.contains("phase0.transient.1"));
    }

    #[test]
    fn duplicate_event_is_idempotent() {
        let mut processor = PromptProcessor::new(PrototypeRulesScorer, [9_u8; 32]).unwrap();
        assert!(matches!(
            processor.process(input(
                "22222222-2222-4222-8222-222222222222",
                "Review this change"
            )),
            Ok(ProcessOutcome::Accepted(_))
        ));
        assert!(matches!(
            processor.process(input(
                "22222222-2222-4222-8222-222222222222",
                "Review this change"
            )),
            Ok(ProcessOutcome::Duplicate)
        ));
        assert!(matches!(
            processor.process(input(
                "22222222-2222-4222-8222-222222222222",
                "A different prompt"
            )),
            Err(ProcessError::IdempotencyConflict)
        ));
    }

    #[test]
    fn v1_evaluator_owns_time_platform_and_emits_only_content_free_coaching() {
        const PROMPT: &str =
            "Implement the existing parser and verify tests pass without network access";
        let evaluator = CorePromptEvaluatorV1::new(
            OfflineRulesScorerV1,
            FixedClock(1_700_000_000_123),
            FixedPlatform,
            [0x44_u8; 32],
        )
        .unwrap();
        let result = evaluator
            .evaluate(&input("33333333-3333-4333-8333-333333333333", PROMPT))
            .unwrap();

        let event_json = String::from_utf8(result.event().canonical_json().unwrap()).unwrap();
        let coaching_json = serde_json::to_string(result.coaching()).unwrap();
        assert!(!event_json.contains(PROMPT));
        assert!(!event_json.contains("private-source-session"));
        assert!(!coaching_json.contains(PROMPT));
        assert!(event_json.contains("\"recorded_at\":\"2023-11-14T22:13:20.123Z\""));
        assert!(event_json.contains("\"os_family\":\"linux\""));
        assert!(event_json.contains("\"architecture\":\"arm64\""));
        assert!(event_json.contains(OFFLINE_ENGINE_VERSION_V1));
        assert!(event_json.contains(OFFLINE_RUBRIC_VERSION_V1));
        assert_eq!(
            result.coaching().recommendation_template_ids,
            vec!["improve.output_specification"]
        );
    }

    #[test]
    fn v1_evaluator_identity_covers_semantics_but_not_retry_local_occurrence_time() {
        let evaluator = CorePromptEvaluatorV1::new(
            OfflineRulesScorerV1,
            FixedClock(1_700_000_000_123),
            FixedPlatform,
            [0x55_u8; 32],
        )
        .unwrap();
        let first = evaluator
            .evaluate(&input(
                "44444444-4444-4444-8444-444444444444",
                "Review this change",
            ))
            .unwrap();
        let same = evaluator
            .evaluate(&input(
                "44444444-4444-4444-8444-444444444444",
                "Review this change",
            ))
            .unwrap();
        let changed = evaluator
            .evaluate(&input(
                "44444444-4444-4444-8444-444444444444",
                "Review a different change",
            ))
            .unwrap();
        let mut retry_with_new_observation_time =
            input("44444444-4444-4444-8444-444444444444", "Review this change");
        retry_with_new_observation_time.occurred_at_ms += 1;
        let retry_with_new_observation_time = evaluator
            .evaluate(&retry_with_new_observation_time)
            .unwrap();
        assert_eq!(
            first.input_identity().database_bytes(),
            same.input_identity().database_bytes()
        );
        assert_ne!(
            first.input_identity().database_bytes(),
            changed.input_identity().database_bytes()
        );
        assert_eq!(
            first.input_identity().database_bytes(),
            retry_with_new_observation_time
                .input_identity()
                .database_bytes()
        );

        let mut explicit_first =
            input("55555555-5555-4555-8555-555555555555", "Review this change");
        explicit_first.source.capture_method = CaptureMethod::CliExplicit;
        let mut explicit_changed_time =
            input("55555555-5555-4555-8555-555555555555", "Review this change");
        explicit_changed_time.source.capture_method = CaptureMethod::CliExplicit;
        explicit_changed_time.occurred_at_ms += 1;
        assert_ne!(
            evaluator
                .evaluate(&explicit_first)
                .unwrap()
                .input_identity()
                .database_bytes(),
            evaluator
                .evaluate(&explicit_changed_time)
                .unwrap()
                .input_identity()
                .database_bytes()
        );
    }

    #[test]
    fn coaching_rejects_non_registry_reason_ids_even_when_syntax_is_safe() {
        assert!(
            content_free_coaching(50, &["private.prompt.canary.must-not-appear".to_owned()])
                .is_err()
        );
    }

    #[test]
    fn rules_only_backend_is_offline_and_safe_fallback() {
        let backend = RulesOnlyBackend;
        let capabilities = backend.capabilities();
        assert!(capabilities.runs_without_network);
        assert_eq!(capabilities.network_boundary, ModelNetworkBoundary::Offline);
        assert_eq!(capabilities.tier, LocalModelTier::Rules);
        assert_eq!(backend.suggest_patch("secret prompt").unwrap(), None);
    }

    fn candidate(
        backend_id: &str,
        tier: LocalModelTier,
        network_boundary: ModelNetworkBoundary,
        priority: u8,
    ) -> LocalModelCapabilities {
        LocalModelCapabilities {
            backend_id: backend_id.to_owned(),
            tier,
            supported_jobs: vec![LocalModelJobKind::ReadinessRerank],
            supported_input_policies: vec![ModelInputPolicy::CurrentPromptOnly],
            structured_output: true,
            max_context_bytes: 65_536,
            runs_without_network: network_boundary == ModelNetworkBoundary::Offline,
            network_boundary,
            enabled: true,
            trusted: true,
            healthy: true,
            local_priority: priority,
        }
    }

    #[test]
    fn local_model_selection_prefers_an_eligible_pin_then_ranked_local_fallback() {
        let candidates = vec![
            candidate(
                "rules-only",
                LocalModelTier::Rules,
                ModelNetworkBoundary::Offline,
                0,
            ),
            candidate(
                "embedded-readiness",
                LocalModelTier::Embedded,
                ModelNetworkBoundary::Offline,
                10,
            ),
        ];
        let allowed = [LocalModelTier::Rules, LocalModelTier::Embedded];
        let mut request = ModelSelectionRequest {
            job: LocalModelJobKind::ReadinessRerank,
            input_policy: ModelInputPolicy::CurrentPromptOnly,
            content_bytes: 512,
            allowed_tiers: &allowed,
            pinned_backend_id: Some("rules-only"),
        };

        assert_eq!(
            select_local_model(&candidates, &request)
                .unwrap()
                .backend_id,
            "rules-only"
        );
        request.pinned_backend_id = Some("missing-backend");
        assert_eq!(
            select_local_model(&candidates, &request)
                .unwrap()
                .backend_id,
            "embedded-readiness"
        );
    }

    #[test]
    fn local_model_selection_rejects_untrusted_remote_or_oversized_candidates() {
        let mut untrusted = candidate(
            "untrusted",
            LocalModelTier::Embedded,
            ModelNetworkBoundary::Offline,
            30,
        );
        untrusted.trusted = false;
        let remote_boundary = candidate(
            "remote-shaped",
            LocalModelTier::Embedded,
            ModelNetworkBoundary::LoopbackOnly,
            20,
        );
        let too_small = LocalModelCapabilities {
            max_context_bytes: 16,
            ..candidate(
                "too-small",
                LocalModelTier::Embedded,
                ModelNetworkBoundary::Offline,
                10,
            )
        };
        let allowed = [LocalModelTier::Embedded];
        let request = ModelSelectionRequest {
            job: LocalModelJobKind::ReadinessRerank,
            input_policy: ModelInputPolicy::CurrentPromptOnly,
            content_bytes: 512,
            allowed_tiers: &allowed,
            pinned_backend_id: None,
        };

        assert_eq!(
            select_local_model(&[untrusted, remote_boundary, too_small], &request),
            Err(ModelError::Unavailable)
        );
    }

    #[test]
    fn external_local_candidate_requires_loopback_boundary() {
        let external = candidate(
            "ollama-loopback",
            LocalModelTier::ExternalLocal,
            ModelNetworkBoundary::LoopbackOnly,
            20,
        );
        let allowed = [LocalModelTier::ExternalLocal];
        let request = ModelSelectionRequest {
            job: LocalModelJobKind::ReadinessRerank,
            input_policy: ModelInputPolicy::CurrentPromptOnly,
            content_bytes: 512,
            allowed_tiers: &allowed,
            pinned_backend_id: None,
        };

        assert_eq!(
            select_local_model(&[external], &request)
                .unwrap()
                .backend_id,
            "ollama-loopback"
        );
    }

    #[test]
    fn native_auth_proof_is_bound_to_origin_and_nonce() {
        let secret = InstallSecret::new([42_u8; 32]).unwrap();
        let challenge_id = URL_SAFE_NO_PAD.encode([1_u8; 32]);
        let challenge = URL_SAFE_NO_PAD.encode([2_u8; 32]);
        let client_nonce = URL_SAFE_NO_PAD.encode([3_u8; 32]);
        let binding = NativeAuthBinding {
            challenge_id: &challenge_id,
            challenge: &challenge,
            client_nonce: &client_nonce,
            extension_origin: "chrome-extension://abcdefghijklmnopabcdefghijklmnop/",
            adapter_id: "dev.measurably.browser-host",
            adapter_version: "0.1.0",
        };
        let proof = create_native_client_proof(&secret, &binding).unwrap();
        verify_native_client_proof(&secret, &binding, &proof).unwrap();
        let server_proof = create_native_server_proof(&secret, &binding).unwrap();
        verify_native_server_proof(&secret, &binding, &server_proof).unwrap();
        assert_ne!(proof, server_proof);
        assert_eq!(
            verify_native_server_proof(&secret, &binding, &proof),
            Err(NativeAuthError::VerificationFailed)
        );
        assert_eq!(
            verify_native_client_proof(&secret, &binding, &server_proof),
            Err(NativeAuthError::VerificationFailed)
        );

        let wrong_origin = NativeAuthBinding {
            extension_origin: "chrome-extension://ponmlkjihgfedcbaponmlkjihgfedcba/",
            ..binding
        };
        assert_eq!(
            verify_native_client_proof(&secret, &wrong_origin, &proof),
            Err(NativeAuthError::VerificationFailed)
        );
    }

    #[test]
    fn native_auth_rejects_malformed_values_without_panicking() {
        let secret = InstallSecret::new([42_u8; 32]).unwrap();
        let binding = NativeAuthBinding {
            challenge_id: "not-base64",
            challenge: "not-base64",
            client_nonce: "not-base64",
            extension_origin: "chrome-extension://abcdefghijklmnopabcdefghijklmnop/",
            adapter_id: "dev.measurably.browser-host",
            adapter_version: "0.1.0",
        };
        assert_eq!(
            create_native_client_proof(&secret, &binding),
            Err(NativeAuthError::InvalidValue)
        );
    }
}
