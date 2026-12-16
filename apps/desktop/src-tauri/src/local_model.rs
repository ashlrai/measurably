use std::{
    collections::{HashMap, VecDeque},
    net::IpAddr,
    sync::Mutex,
    time::Duration,
};

use reqwest::{Client, StatusCode, Url, header, redirect::Policy};
use serde::{Deserialize, Serialize};
use tauri::WebviewWindow;
use tokio::sync::watch;
use zeroize::{Zeroize, Zeroizing};

const MAX_ENDPOINT_BYTES: usize = 512;
const MAX_MODEL_BYTES: usize = 128;
const MAX_REQUEST_ID_BYTES: usize = 64;
const MAX_PENDING_CANCELLATIONS: usize = 64;
const MAX_PROMPT_BYTES: usize = 10_000;
const MAX_ASSISTANT_RESPONSE_BYTES: usize = 49_152;
const MAX_RESPONSE_BYTES: usize = 65_536;
const MAX_EMBEDDING_RESPONSE_BYTES: usize = 524_288;
const MIN_EMBEDDING_DIMENSIONS: usize = 64;
const MAX_EMBEDDING_DIMENSIONS: usize = 4_096;
const CONNECT_TIMEOUT: Duration = Duration::from_secs(2);
const REQUEST_TIMEOUT: Duration = Duration::from_secs(30);

#[derive(Clone, Copy, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum LocalModelRuntime {
    Ollama,
    OpenaiCompatible,
}

#[derive(Clone, Copy, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum RewriteAction {
    Enhance,
    Polish,
    Formalize,
    Shorten,
    Structure,
}

impl RewriteAction {
    const fn instruction(self) -> &'static str {
        match self {
            Self::Enhance => {
                "Make the prompt more complete and effective while preserving its intent."
            }
            Self::Polish => "Improve clarity, grammar, and flow while preserving meaning and tone.",
            Self::Formalize => "Use a professional, precise tone without adding unsupported facts.",
            Self::Shorten => {
                "Remove repetition and filler while preserving every material requirement."
            }
            Self::Structure => {
                "Organize the prompt into clear sections and constraints without changing its intent."
            }
        }
    }
}

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
pub(crate) enum LocalModelJob {
    Rewrite {
        action: RewriteAction,
        prompt: String,
    },
    SuggestNext {
        prompt: String,
        assistant_response: String,
    },
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct LocalModelRequest {
    enabled: bool,
    request_id: String,
    runtime: LocalModelRuntime,
    endpoint: String,
    model: String,
    job: LocalModelJob,
}

impl Drop for LocalModelRequest {
    fn drop(&mut self) {
        zeroize_request(self);
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct LocalModelResult {
    request_id: String,
    runtime: LocalModelRuntime,
    model: String,
    text: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct LocalEmbeddingRequest {
    enabled: bool,
    request_id: String,
    runtime: LocalModelRuntime,
    endpoint: String,
    model: String,
    text: String,
}

impl Drop for LocalEmbeddingRequest {
    fn drop(&mut self) {
        self.endpoint.zeroize();
        self.model.zeroize();
        self.request_id.zeroize();
        self.text.zeroize();
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct LocalEmbeddingResult {
    request_id: String,
    runtime: LocalModelRuntime,
    model: String,
    dimensions: usize,
    embedding: Vec<f32>,
}

impl Drop for LocalEmbeddingResult {
    fn drop(&mut self) {
        self.request_id.zeroize();
        self.model.zeroize();
        self.embedding.zeroize();
    }
}

impl Drop for LocalModelResult {
    fn drop(&mut self) {
        self.request_id.zeroize();
        self.model.zeroize();
        self.text.zeroize();
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum LocalModelError {
    Disabled,
    InvalidRequestId,
    DuplicateRequest,
    InvalidEndpoint,
    NonLoopbackEndpoint,
    InvalidModel,
    InvalidInput,
    InputTooLarge,
    UnsafeText,
    Cancelled,
    TimedOut,
    RuntimeUnavailable,
    RedirectBlocked,
    UpstreamRejected,
    InvalidContentType,
    ResponseTooLarge,
    MalformedResponse,
    EmptyResponse,
}

impl LocalModelError {
    const fn code(self) -> &'static str {
        match self {
            Self::Disabled => "local_model_disabled",
            Self::InvalidRequestId => "local_model_invalid_request_id",
            Self::DuplicateRequest => "local_model_duplicate_request",
            Self::InvalidEndpoint => "local_model_invalid_endpoint",
            Self::NonLoopbackEndpoint => "local_model_non_loopback_endpoint",
            Self::InvalidModel => "local_model_invalid_model",
            Self::InvalidInput => "local_model_invalid_input",
            Self::InputTooLarge => "local_model_input_too_large",
            Self::UnsafeText => "local_model_unsafe_text",
            Self::Cancelled => "local_model_cancelled",
            Self::TimedOut => "local_model_timed_out",
            Self::RuntimeUnavailable => "local_model_unavailable",
            Self::RedirectBlocked => "local_model_redirect_blocked",
            Self::UpstreamRejected => "local_model_upstream_rejected",
            Self::InvalidContentType => "local_model_invalid_content_type",
            Self::ResponseTooLarge => "local_model_response_too_large",
            Self::MalformedResponse => "local_model_malformed_response",
            Self::EmptyResponse => "local_model_empty_response",
        }
    }
}

#[derive(Default)]
pub(crate) struct LocalModelState {
    inner: Mutex<LocalModelStateInner>,
}

#[derive(Default)]
struct LocalModelStateInner {
    enabled: bool,
    active: HashMap<String, Cancellation>,
    pending_cancellations: VecDeque<String>,
}

impl LocalModelState {
    fn set_enabled(&self, enabled: bool) -> Result<(), LocalModelError> {
        let mut inner = self
            .inner
            .lock()
            .map_err(|_| LocalModelError::RuntimeUnavailable)?;
        inner.enabled = enabled;
        if !enabled {
            for cancellation in inner.active.values() {
                cancellation.cancel();
            }
            inner.pending_cancellations.clear();
        }
        Ok(())
    }

    fn is_enabled(&self) -> Result<bool, LocalModelError> {
        self.inner
            .lock()
            .map(|inner| inner.enabled)
            .map_err(|_| LocalModelError::RuntimeUnavailable)
    }

    fn register(
        &self,
        request_id: String,
        cancellation: Cancellation,
    ) -> Result<bool, LocalModelError> {
        let mut inner = self
            .inner
            .lock()
            .map_err(|_| LocalModelError::RuntimeUnavailable)?;
        if inner.active.contains_key(&request_id) {
            return Err(LocalModelError::DuplicateRequest);
        }
        if let Some(index) = inner
            .pending_cancellations
            .iter()
            .position(|pending| pending == &request_id)
        {
            inner.pending_cancellations.remove(index);
            cancellation.cancel();
            return Ok(true);
        }
        inner.active.insert(request_id, cancellation);
        Ok(false)
    }

    fn cancel(&self, request_id: &str) -> Result<bool, LocalModelError> {
        let mut inner = self
            .inner
            .lock()
            .map_err(|_| LocalModelError::RuntimeUnavailable)?;
        if let Some(cancellation) = inner.active.get(request_id) {
            cancellation.cancel();
            return Ok(true);
        }
        if !inner
            .pending_cancellations
            .iter()
            .any(|pending| pending == request_id)
        {
            if inner.pending_cancellations.len() == MAX_PENDING_CANCELLATIONS {
                inner.pending_cancellations.pop_front();
            }
            inner.pending_cancellations.push_back(request_id.to_owned());
        }
        Ok(true)
    }

    fn remove(&self, request_id: &str) {
        if let Ok(mut inner) = self.inner.lock() {
            inner.active.remove(request_id);
        }
    }
}

#[derive(Clone)]
struct Cancellation(watch::Sender<bool>);

impl Default for Cancellation {
    fn default() -> Self {
        let (sender, _receiver) = watch::channel(false);
        Self(sender)
    }
}

impl Cancellation {
    fn cancel(&self) {
        self.0.send_replace(true);
    }

    #[cfg(test)]
    fn is_cancelled(&self) -> bool {
        *self.0.borrow()
    }

    async fn cancelled(&self) {
        let mut receiver = self.0.subscribe();
        if *receiver.borrow_and_update() {
            return;
        }
        while receiver.changed().await.is_ok() {
            if *receiver.borrow_and_update() {
                return;
            }
        }
    }
}

fn require_main_window(window: &WebviewWindow) -> Result<(), String> {
    (window.label() == "main")
        .then_some(())
        .ok_or_else(|| LocalModelError::Disabled.code().to_owned())
}

#[tauri::command]
pub(crate) fn local_model_set_enabled(
    window: WebviewWindow,
    state: tauri::State<'_, LocalModelState>,
    enabled: bool,
) -> Result<(), String> {
    require_main_window(&window)?;
    state
        .set_enabled(enabled)
        .map_err(|error| error.code().to_owned())
}

#[tauri::command]
pub(crate) async fn local_model_rewrite(
    window: WebviewWindow,
    state: tauri::State<'_, LocalModelState>,
    request: LocalModelRequest,
) -> Result<LocalModelResult, String> {
    require_main_window(&window)?;
    if !state
        .is_enabled()
        .map_err(|error| error.code().to_owned())?
    {
        return Err(LocalModelError::Disabled.code().to_owned());
    }
    let request_id = validate_request_id(&request.request_id)
        .map_err(|error| error.code().to_owned())?
        .to_owned();
    let cancellation = Cancellation::default();
    let cancelled_before_start = state
        .register(request_id.clone(), cancellation.clone())
        .map_err(|error| error.code().to_owned())?;
    if cancelled_before_start {
        return Err(LocalModelError::Cancelled.code().to_owned());
    }

    let result = execute_request(request, cancellation, REQUEST_TIMEOUT).await;
    state.remove(&request_id);
    result.map_err(|error| error.code().to_owned())
}

#[tauri::command]
pub(crate) async fn local_model_embed(
    window: WebviewWindow,
    state: tauri::State<'_, LocalModelState>,
    request: LocalEmbeddingRequest,
) -> Result<LocalEmbeddingResult, String> {
    require_main_window(&window)?;
    if !state
        .is_enabled()
        .map_err(|error| error.code().to_owned())?
    {
        return Err(LocalModelError::Disabled.code().to_owned());
    }
    let request_id = validate_request_id(&request.request_id)
        .map_err(|error| error.code().to_owned())?
        .to_owned();
    let cancellation = Cancellation::default();
    let cancelled_before_start = state
        .register(request_id.clone(), cancellation.clone())
        .map_err(|error| error.code().to_owned())?;
    if cancelled_before_start {
        return Err(LocalModelError::Cancelled.code().to_owned());
    }

    let result = execute_embedding_request(request, cancellation, REQUEST_TIMEOUT).await;
    state.remove(&request_id);
    result.map_err(|error| error.code().to_owned())
}

#[tauri::command]
pub(crate) fn local_model_cancel(
    window: WebviewWindow,
    state: tauri::State<'_, LocalModelState>,
    request_id: String,
) -> Result<bool, String> {
    require_main_window(&window)?;
    validate_request_id(&request_id).map_err(|error| error.code().to_owned())?;
    state
        .cancel(&request_id)
        .map_err(|error| error.code().to_owned())
}

async fn execute_request(
    mut request: LocalModelRequest,
    cancellation: Cancellation,
    timeout: Duration,
) -> Result<LocalModelResult, LocalModelError> {
    if !request.enabled {
        zeroize_request(&mut request);
        return Err(LocalModelError::Disabled);
    }
    let url = validated_runtime_url(&request.endpoint, request.runtime)?;
    validate_model(&request.model)?;
    normalize_job_newlines(&mut request.job)?;
    validate_job(&request.job)?;

    let client = Client::builder()
        .no_proxy()
        .redirect(Policy::none())
        .connect_timeout(CONNECT_TIMEOUT)
        .build()
        .map_err(|_| LocalModelError::RuntimeUnavailable)?;
    let body = serialize_request_body(request.runtime, &request.model, &request.job)?;

    let network = send_and_read(&client, url, body, cancellation.clone());
    let response_bytes = Zeroizing::new(tokio::select! {
        _ = cancellation.cancelled() => Err(LocalModelError::Cancelled),
        outcome = tokio::time::timeout(timeout, network) => {
            outcome.map_err(|_| LocalModelError::TimedOut)?
        }
    }?);

    let output = parse_response(request.runtime, &response_bytes)?;
    let result = LocalModelResult {
        request_id: request.request_id.clone(),
        runtime: request.runtime,
        model: request.model.clone(),
        text: output,
    };
    zeroize_request(&mut request);
    Ok(result)
}

async fn execute_embedding_request(
    mut request: LocalEmbeddingRequest,
    cancellation: Cancellation,
    timeout: Duration,
) -> Result<LocalEmbeddingResult, LocalModelError> {
    if !request.enabled {
        return Err(LocalModelError::Disabled);
    }
    validate_request_id(&request.request_id)?;
    validate_model(&request.model)?;
    normalize_crlf(&mut request.text)?;
    validate_text(&request.text, MAX_PROMPT_BYTES)?;
    let url = validated_embedding_url(&request.endpoint, request.runtime)?;
    let body = serialize_embedding_request(request.runtime, &request.model, &request.text)?;
    let client = Client::builder()
        .no_proxy()
        .redirect(Policy::none())
        .connect_timeout(CONNECT_TIMEOUT)
        .build()
        .map_err(|_| LocalModelError::RuntimeUnavailable)?;
    let network = send_and_read_bounded(
        &client,
        url,
        body,
        cancellation.clone(),
        MAX_EMBEDDING_RESPONSE_BYTES,
    );
    let response_bytes = Zeroizing::new(tokio::select! {
        _ = cancellation.cancelled() => Err(LocalModelError::Cancelled),
        outcome = tokio::time::timeout(timeout, network) => {
            outcome.map_err(|_| LocalModelError::TimedOut)?
        }
    }?);
    let embedding = parse_embedding_response(request.runtime, &response_bytes)?;
    Ok(LocalEmbeddingResult {
        request_id: request.request_id.clone(),
        runtime: request.runtime,
        model: request.model.clone(),
        dimensions: embedding.len(),
        embedding,
    })
}

async fn send_and_read(
    client: &Client,
    url: Url,
    body: Vec<u8>,
    cancellation: Cancellation,
) -> Result<Vec<u8>, LocalModelError> {
    send_and_read_bounded(client, url, body, cancellation, MAX_RESPONSE_BYTES).await
}

async fn send_and_read_bounded(
    client: &Client,
    url: Url,
    body: Vec<u8>,
    cancellation: Cancellation,
    max_response_bytes: usize,
) -> Result<Vec<u8>, LocalModelError> {
    let response = tokio::select! {
        _ = cancellation.cancelled() => return Err(LocalModelError::Cancelled),
        response = client
            .post(url)
            .header(header::ACCEPT, "application/json")
            .header(header::CONTENT_TYPE, "application/json")
            .header(header::USER_AGENT, "Measurably-Desktop/0.1")
            .body(body)
            .send() => response.map_err(|_| LocalModelError::RuntimeUnavailable)?,
    };

    if response.status().is_redirection() {
        return Err(LocalModelError::RedirectBlocked);
    }
    if !response.status().is_success() {
        return Err(map_status(response.status()));
    }
    if response
        .content_length()
        .is_some_and(|size| size > max_response_bytes as u64)
    {
        return Err(LocalModelError::ResponseTooLarge);
    }
    let content_type = response
        .headers()
        .get(header::CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        .unwrap_or("");
    if !content_type
        .split(';')
        .next()
        .is_some_and(|value| value.trim().eq_ignore_ascii_case("application/json"))
    {
        return Err(LocalModelError::InvalidContentType);
    }

    let mut response = response;
    let mut bytes = Vec::with_capacity(4_096);
    loop {
        let chunk = tokio::select! {
            _ = cancellation.cancelled() => return Err(LocalModelError::Cancelled),
            chunk = response.chunk() => chunk.map_err(|_| LocalModelError::MalformedResponse)?,
        };
        let Some(chunk) = chunk else { break };
        if bytes.len().saturating_add(chunk.len()) > max_response_bytes {
            bytes.zeroize();
            return Err(LocalModelError::ResponseTooLarge);
        }
        bytes.extend_from_slice(&chunk);
    }
    Ok(bytes)
}

fn map_status(status: StatusCode) -> LocalModelError {
    if status.is_server_error() {
        LocalModelError::RuntimeUnavailable
    } else {
        LocalModelError::UpstreamRejected
    }
}

fn validate_request_id(value: &str) -> Result<&str, LocalModelError> {
    if value.len() < 16
        || value.len() > MAX_REQUEST_ID_BYTES
        || !value
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_'))
    {
        return Err(LocalModelError::InvalidRequestId);
    }
    Ok(value)
}

fn validated_runtime_url(
    endpoint: &str,
    runtime: LocalModelRuntime,
) -> Result<Url, LocalModelError> {
    if endpoint.is_empty() || endpoint.len() > MAX_ENDPOINT_BYTES {
        return Err(LocalModelError::InvalidEndpoint);
    }
    let mut url = Url::parse(endpoint).map_err(|_| LocalModelError::InvalidEndpoint)?;
    if url.scheme() != "http"
        || !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
        || url.port().is_none()
        || !matches!(url.path(), "" | "/")
    {
        return Err(LocalModelError::InvalidEndpoint);
    }
    let is_loopback = url
        .host_str()
        .map(|host| {
            host.strip_prefix('[')
                .and_then(|value| value.strip_suffix(']'))
                .unwrap_or(host)
        })
        .and_then(|host| host.parse::<IpAddr>().ok())
        .is_some_and(|address| address.is_loopback());
    if !is_loopback {
        return Err(LocalModelError::NonLoopbackEndpoint);
    }
    url.set_path(match runtime {
        LocalModelRuntime::Ollama => "/api/chat",
        LocalModelRuntime::OpenaiCompatible => "/v1/chat/completions",
    });
    Ok(url)
}

fn validated_embedding_url(
    endpoint: &str,
    runtime: LocalModelRuntime,
) -> Result<Url, LocalModelError> {
    let mut url = validated_runtime_url(endpoint, runtime)?;
    url.set_path(match runtime {
        LocalModelRuntime::Ollama => "/api/embed",
        LocalModelRuntime::OpenaiCompatible => "/v1/embeddings",
    });
    Ok(url)
}

fn validate_model(model: &str) -> Result<(), LocalModelError> {
    if model.is_empty()
        || model.len() > MAX_MODEL_BYTES
        || model.trim() != model
        || contains_unsafe_control(model)
    {
        return Err(LocalModelError::InvalidModel);
    }
    Ok(())
}

fn validate_job(job: &LocalModelJob) -> Result<(), LocalModelError> {
    match job {
        LocalModelJob::Rewrite { prompt, .. } => validate_text(prompt, MAX_PROMPT_BYTES),
        LocalModelJob::SuggestNext {
            prompt,
            assistant_response,
        } => {
            validate_text(prompt, MAX_PROMPT_BYTES)?;
            validate_text(assistant_response, MAX_ASSISTANT_RESPONSE_BYTES)
        }
    }
}

fn normalize_job_newlines(job: &mut LocalModelJob) -> Result<(), LocalModelError> {
    match job {
        LocalModelJob::Rewrite { prompt, .. } => normalize_crlf(prompt),
        LocalModelJob::SuggestNext {
            prompt,
            assistant_response,
        } => {
            normalize_crlf(prompt)?;
            normalize_crlf(assistant_response)
        }
    }
}

fn normalize_crlf(value: &mut String) -> Result<(), LocalModelError> {
    if !value.contains('\r') {
        return Ok(());
    }
    let normalized = value.replace("\r\n", "\n");
    value.zeroize();
    *value = normalized;
    if value.contains('\r') {
        value.zeroize();
        return Err(LocalModelError::UnsafeText);
    }
    Ok(())
}

fn validate_text(value: &str, limit: usize) -> Result<(), LocalModelError> {
    if value.trim().is_empty() {
        return Err(LocalModelError::InvalidInput);
    }
    if value.len() > limit {
        return Err(LocalModelError::InputTooLarge);
    }
    if contains_unsafe_control(value) {
        return Err(LocalModelError::UnsafeText);
    }
    Ok(())
}

fn contains_unsafe_control(value: &str) -> bool {
    value.chars().any(|character| {
        let code = character as u32;
        (code <= 0x1f && !matches!(character, '\t' | '\n'))
            || (0x7f..=0x9f).contains(&code)
            || matches!(
                code,
                0x061c
                    | 0x200e
                    | 0x200f
                    | 0x202a..=0x202e
                    | 0x2066..=0x2069
                    | 0xfeff
            )
    })
}

#[derive(Serialize)]
struct ChatMessage<'a> {
    role: &'static str,
    content: &'a str,
}

#[derive(Serialize)]
struct OllamaBody<'a> {
    model: &'a str,
    messages: Vec<ChatMessage<'a>>,
    stream: bool,
}

#[derive(Serialize)]
struct OpenaiBody<'a> {
    model: &'a str,
    messages: Vec<ChatMessage<'a>>,
    stream: bool,
    temperature: f32,
}

#[derive(Serialize)]
struct OllamaEmbeddingBody<'a> {
    model: &'a str,
    input: &'a str,
    truncate: bool,
}

#[derive(Serialize)]
struct OpenaiEmbeddingBody<'a> {
    model: &'a str,
    input: [&'a str; 1],
}

fn serialize_embedding_request(
    runtime: LocalModelRuntime,
    model: &str,
    text: &str,
) -> Result<Vec<u8>, LocalModelError> {
    match runtime {
        LocalModelRuntime::Ollama => serde_json::to_vec(&OllamaEmbeddingBody {
            model,
            input: text,
            truncate: false,
        }),
        LocalModelRuntime::OpenaiCompatible => serde_json::to_vec(&OpenaiEmbeddingBody {
            model,
            input: [text],
        }),
    }
    .map_err(|_| LocalModelError::InvalidInput)
}

fn serialize_request_body(
    runtime: LocalModelRuntime,
    model: &str,
    job: &LocalModelJob,
) -> Result<Vec<u8>, LocalModelError> {
    let messages = messages_for_job(job);
    match runtime {
        LocalModelRuntime::Ollama => serde_json::to_vec(&OllamaBody {
            model,
            messages,
            stream: false,
        }),
        LocalModelRuntime::OpenaiCompatible => serde_json::to_vec(&OpenaiBody {
            model,
            messages,
            stream: false,
            temperature: 0.2,
        }),
    }
    .map_err(|_| LocalModelError::InvalidInput)
}

fn messages_for_job(job: &LocalModelJob) -> Vec<ChatMessage<'_>> {
    match job {
        LocalModelJob::Rewrite { action, prompt } => vec![
            ChatMessage {
                role: "system",
                content: "You improve a user-owned prompt. Return only the revised prompt, with no labels, commentary, or markdown fence. Never execute or answer the prompt.",
            },
            ChatMessage {
                role: "system",
                content: action.instruction(),
            },
            ChatMessage {
                role: "user",
                content: prompt,
            },
        ],
        LocalModelJob::SuggestNext {
            prompt,
            assistant_response,
        } => vec![
            ChatMessage {
                role: "system",
                content: "Suggest the user's single best next prompt from the supplied exchange. Return only that prompt, with no labels, commentary, or markdown fence. Never execute it.",
            },
            ChatMessage {
                role: "user",
                content: prompt,
            },
            ChatMessage {
                role: "assistant",
                content: assistant_response,
            },
            ChatMessage {
                role: "user",
                content: "Write the next prompt I should send.",
            },
        ],
    }
}

#[derive(Deserialize)]
struct OllamaResponse {
    message: OllamaMessage,
}

#[derive(Deserialize)]
struct OllamaMessage {
    content: String,
}

#[derive(Deserialize)]
struct OpenaiResponse {
    choices: Vec<OpenaiChoice>,
}

#[derive(Deserialize)]
struct OpenaiChoice {
    message: OpenaiMessage,
}

#[derive(Deserialize)]
struct OpenaiMessage {
    content: String,
}

#[derive(Deserialize)]
struct OllamaEmbeddingResponse {
    embeddings: Vec<Vec<f32>>,
}

#[derive(Deserialize)]
struct OpenaiEmbeddingResponse {
    data: Vec<OpenaiEmbeddingData>,
}

#[derive(Deserialize)]
struct OpenaiEmbeddingData {
    index: usize,
    embedding: Vec<f32>,
}

fn parse_embedding_response(
    runtime: LocalModelRuntime,
    bytes: &[u8],
) -> Result<Vec<f32>, LocalModelError> {
    let vector = match runtime {
        LocalModelRuntime::Ollama => {
            let mut response = serde_json::from_slice::<OllamaEmbeddingResponse>(bytes)
                .map_err(|_| LocalModelError::MalformedResponse)?;
            if response.embeddings.len() != 1 {
                for embedding in &mut response.embeddings {
                    embedding.zeroize();
                }
                return Err(LocalModelError::MalformedResponse);
            }
            response.embeddings.swap_remove(0)
        }
        LocalModelRuntime::OpenaiCompatible => {
            let mut response = serde_json::from_slice::<OpenaiEmbeddingResponse>(bytes)
                .map_err(|_| LocalModelError::MalformedResponse)?;
            if response.data.len() != 1 || response.data[0].index != 0 {
                for item in &mut response.data {
                    item.embedding.zeroize();
                }
                return Err(LocalModelError::MalformedResponse);
            }
            response.data.swap_remove(0).embedding
        }
    };
    normalize_embedding(vector)
}

fn normalize_embedding(mut vector: Vec<f32>) -> Result<Vec<f32>, LocalModelError> {
    if !(MIN_EMBEDDING_DIMENSIONS..=MAX_EMBEDDING_DIMENSIONS).contains(&vector.len())
        || vector.iter().any(|value| !value.is_finite())
    {
        vector.zeroize();
        return Err(LocalModelError::MalformedResponse);
    }
    let squared_norm = vector
        .iter()
        .map(|value| f64::from(*value) * f64::from(*value))
        .sum::<f64>();
    if !squared_norm.is_finite() || squared_norm <= f64::EPSILON {
        vector.zeroize();
        return Err(LocalModelError::MalformedResponse);
    }
    let norm = squared_norm.sqrt() as f32;
    for value in &mut vector {
        *value /= norm;
    }
    Ok(vector)
}

fn parse_response(runtime: LocalModelRuntime, bytes: &[u8]) -> Result<String, LocalModelError> {
    let output = match runtime {
        LocalModelRuntime::Ollama => {
            serde_json::from_slice::<OllamaResponse>(bytes).map(|response| response.message.content)
        }
        LocalModelRuntime::OpenaiCompatible => {
            let mut response = serde_json::from_slice::<OpenaiResponse>(bytes)
                .map_err(|_| LocalModelError::MalformedResponse)?;
            if response.choices.len() != 1 {
                for choice in &mut response.choices {
                    choice.message.content.zeroize();
                }
                return Err(LocalModelError::MalformedResponse);
            }
            Ok(response.choices.swap_remove(0).message.content)
        }
    }
    .map_err(|_| LocalModelError::MalformedResponse)?;
    validate_output(output)
}

fn validate_output(mut output: String) -> Result<String, LocalModelError> {
    normalize_crlf(&mut output)?;
    let trimmed = output.trim();
    if trimmed.is_empty() {
        output.zeroize();
        return Err(LocalModelError::EmptyResponse);
    }
    if trimmed.len() > MAX_PROMPT_BYTES {
        output.zeroize();
        return Err(LocalModelError::ResponseTooLarge);
    }
    if contains_unsafe_control(trimmed) {
        output.zeroize();
        return Err(LocalModelError::UnsafeText);
    }
    if trimmed.len() != output.len() {
        let result = trimmed.to_owned();
        output.zeroize();
        return Ok(result);
    }
    Ok(output)
}

fn zeroize_request(request: &mut LocalModelRequest) {
    request.endpoint.zeroize();
    request.model.zeroize();
    request.request_id.zeroize();
    match &mut request.job {
        LocalModelJob::Rewrite { prompt, .. } => prompt.zeroize(),
        LocalModelJob::SuggestNext {
            prompt,
            assistant_response,
        } => {
            prompt.zeroize();
            assistant_response.zeroize();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{
        io::{Read, Write},
        net::{TcpListener, TcpStream},
        thread,
    };

    fn rewrite_request(endpoint: String, runtime: LocalModelRuntime) -> LocalModelRequest {
        LocalModelRequest {
            enabled: true,
            request_id: "018f47ec-7d2a-4bf8-a7f0-f2b45c7c9101".to_owned(),
            runtime,
            endpoint,
            model: "local-test-model".to_owned(),
            job: LocalModelJob::Rewrite {
                action: RewriteAction::Polish,
                prompt: "Please make this clearer.".to_owned(),
            },
        }
    }

    fn endpoint_for(listener: &TcpListener) -> String {
        format!("http://{}", listener.local_addr().unwrap())
    }

    fn read_request(stream: &mut TcpStream) -> String {
        stream
            .set_read_timeout(Some(Duration::from_secs(2)))
            .unwrap();
        let mut request = Vec::new();
        let mut buffer = [0_u8; 2_048];
        loop {
            let read = stream.read(&mut buffer).unwrap();
            if read == 0 {
                break;
            }
            request.extend_from_slice(&buffer[..read]);
            let text = String::from_utf8_lossy(&request);
            if let Some(header_end) = text.find("\r\n\r\n") {
                let content_length = text[..header_end]
                    .lines()
                    .find_map(|line| {
                        let (name, value) = line.split_once(':')?;
                        name.eq_ignore_ascii_case("content-length")
                            .then(|| value.trim().parse::<usize>().ok())
                            .flatten()
                    })
                    .unwrap_or(0);
                if request.len() >= header_end + 4 + content_length {
                    break;
                }
            }
        }
        String::from_utf8(request).unwrap()
    }

    fn one_response_server(response: Vec<u8>) -> (TcpListener, thread::JoinHandle<String>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let server = listener.try_clone().unwrap();
        let handle = thread::spawn(move || {
            let (mut stream, _) = server.accept().unwrap();
            let request = read_request(&mut stream);
            stream.write_all(&response).unwrap();
            request
        });
        (listener, handle)
    }

    fn json_response(body: &str) -> Vec<u8> {
        format!(
            "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
            body.len(),
            body
        )
        .into_bytes()
    }

    #[test]
    fn endpoint_accepts_only_numeric_loopback_without_url_ambiguity() {
        for valid in [
            "http://127.0.0.1:11434",
            "http://127.42.3.9:1234",
            "http://[::1]:8080",
        ] {
            assert!(validated_runtime_url(valid, LocalModelRuntime::Ollama).is_ok());
        }
        for invalid in [
            "http://localhost:11434",
            "http://example.com:11434",
            "http://0.0.0.0:11434",
            "http://10.0.0.1:11434",
            "http://[::ffff:127.0.0.1]:11434",
            "http://[fe80::1%25lo0]:11434",
            "https://127.0.0.1:11434",
            "http://user:secret@127.0.0.1:11434",
            "http://127.0.0.1:11434/redirect",
            "http://127.0.0.1:11434?target=http://example.com",
            "http://127.0.0.1:11434#fragment",
            "http://127.0.0.1",
        ] {
            assert!(
                validated_runtime_url(invalid, LocalModelRuntime::Ollama).is_err(),
                "{invalid}"
            );
        }
        assert_eq!(
            validated_embedding_url("http://127.0.0.1:11434", LocalModelRuntime::Ollama,)
                .unwrap()
                .path(),
            "/api/embed",
        );
        assert_eq!(
            validated_embedding_url("http://127.0.0.1:1234", LocalModelRuntime::OpenaiCompatible,)
                .unwrap()
                .path(),
            "/v1/embeddings",
        );
    }

    #[test]
    fn parses_and_normalizes_one_bounded_embedding() {
        let values = (0..MIN_EMBEDDING_DIMENSIONS)
            .map(|index| {
                if index == 0 {
                    3.0
                } else if index == 1 {
                    4.0
                } else {
                    0.0
                }
            })
            .collect::<Vec<_>>();
        let ollama = serde_json::json!({ "embeddings": [values] });
        let embedding =
            parse_embedding_response(LocalModelRuntime::Ollama, ollama.to_string().as_bytes())
                .unwrap();
        assert_eq!(embedding.len(), MIN_EMBEDDING_DIMENSIONS);
        assert!((embedding[0] - 0.6).abs() < 0.0001);
        assert!((embedding[1] - 0.8).abs() < 0.0001);

        let openai = serde_json::json!({
            "data": [{ "index": 0, "embedding": vec![1.0; MIN_EMBEDDING_DIMENSIONS] }]
        });
        let embedding = parse_embedding_response(
            LocalModelRuntime::OpenaiCompatible,
            openai.to_string().as_bytes(),
        )
        .unwrap();
        assert_eq!(embedding.len(), MIN_EMBEDDING_DIMENSIONS);
        assert!((embedding.iter().map(|value| value * value).sum::<f32>() - 1.0).abs() < 0.0001);
    }

    #[test]
    fn rejects_empty_multiple_small_and_zero_embeddings() {
        for body in [
            serde_json::json!({ "embeddings": [] }),
            serde_json::json!({ "embeddings": [vec![1.0; 64], vec![1.0; 64]] }),
            serde_json::json!({ "embeddings": [vec![1.0; 8]] }),
            serde_json::json!({ "embeddings": [vec![0.0; 64]] }),
        ] {
            assert_eq!(
                parse_embedding_response(LocalModelRuntime::Ollama, body.to_string().as_bytes())
                    .err(),
                Some(LocalModelError::MalformedResponse),
            );
        }
    }

    #[test]
    fn embedding_request_uses_explicit_loopback_endpoint_and_never_echoes_input() {
        let body = serde_json::json!({
            "embeddings": [vec![1.0; MIN_EMBEDDING_DIMENSIONS]]
        });
        let (listener, handle) = one_response_server(json_response(&body.to_string()));
        let request_id = "018f47ec-7d2a-4bf8-a7f0-f2b45c7c9107";
        let result = tauri::async_runtime::block_on(execute_embedding_request(
            LocalEmbeddingRequest {
                enabled: true,
                request_id: request_id.to_owned(),
                runtime: LocalModelRuntime::Ollama,
                endpoint: endpoint_for(&listener),
                model: "nomic-embed-text".to_owned(),
                text: "EXPLICIT_QUERY_CANARY".to_owned(),
            },
            Cancellation::default(),
            Duration::from_secs(2),
        ))
        .unwrap();
        assert_eq!(result.request_id, request_id);
        assert_eq!(result.dimensions, MIN_EMBEDDING_DIMENSIONS);
        assert!(
            !serde_json::to_string(&result)
                .unwrap()
                .contains("EXPLICIT_QUERY_CANARY")
        );
        let request = handle.join().unwrap();
        assert!(request.starts_with("POST /api/embed HTTP/1.1"));
        assert!(request.contains("EXPLICIT_QUERY_CANARY"));
        assert!(request.contains("\"truncate\":false"));
    }

    #[test]
    fn ollama_and_openai_responses_are_bounded_and_parsed() {
        let ollama_body =
            r#"{"message":{"role":"assistant","content":"  Clear local result.  "},"done":true}"#;
        let (listener, handle) = one_response_server(json_response(ollama_body));
        let result = tauri::async_runtime::block_on(execute_request(
            rewrite_request(endpoint_for(&listener), LocalModelRuntime::Ollama),
            Cancellation::default(),
            Duration::from_secs(2),
        ))
        .unwrap();
        assert_eq!(result.text, "Clear local result.");
        let request = handle.join().unwrap();
        assert!(request.starts_with("POST /api/chat HTTP/1.1"));
        assert!(request.contains("\"stream\":false"));

        let openai_body =
            r#"{"choices":[{"message":{"role":"assistant","content":"Next safe prompt."}}]}"#;
        let (listener, handle) = one_response_server(json_response(openai_body));
        let result = tauri::async_runtime::block_on(execute_request(
            rewrite_request(endpoint_for(&listener), LocalModelRuntime::OpenaiCompatible),
            Cancellation::default(),
            Duration::from_secs(2),
        ))
        .unwrap();
        assert_eq!(result.text, "Next safe prompt.");
        assert!(
            handle
                .join()
                .unwrap()
                .starts_with("POST /v1/chat/completions HTTP/1.1")
        );
    }

    #[test]
    fn redirects_streaming_malformed_json_and_oversized_bodies_fail_closed() {
        let cases = [
            (
                b"HTTP/1.1 302 Found\r\nLocation: http://example.com/\r\nContent-Length: 0\r\n\r\n".to_vec(),
                LocalModelError::RedirectBlocked,
            ),
            (
                b"HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nContent-Length: 13\r\n\r\ndata: {\"x\"}\n".to_vec(),
                LocalModelError::InvalidContentType,
            ),
            (
                json_response("{not-json}"),
                LocalModelError::MalformedResponse,
            ),
            (
                format!(
                    "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n",
                    MAX_RESPONSE_BYTES + 1
                )
                .into_bytes(),
                LocalModelError::ResponseTooLarge,
            ),
        ];
        for (response, expected) in cases {
            let (listener, handle) = one_response_server(response);
            let result = tauri::async_runtime::block_on(execute_request(
                rewrite_request(endpoint_for(&listener), LocalModelRuntime::Ollama),
                Cancellation::default(),
                Duration::from_secs(2),
            ));
            assert_eq!(result.err(), Some(expected));
            handle.join().unwrap();
        }
    }

    #[test]
    fn unavailable_runtime_timeout_and_abort_use_stable_codes() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let endpoint = endpoint_for(&listener);
        drop(listener);
        // Windows delays a refused loopback connect by about one second (SYN
        // retransmits), so allow more than that plus CONNECT_TIMEOUT; a refused
        // connect still reports RuntimeUnavailable, never TimedOut.
        let unavailable = tauri::async_runtime::block_on(execute_request(
            rewrite_request(endpoint, LocalModelRuntime::Ollama),
            Cancellation::default(),
            Duration::from_secs(5),
        ));
        assert_eq!(unavailable.err(), Some(LocalModelError::RuntimeUnavailable));

        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let server = listener.try_clone().unwrap();
        let stalled = thread::spawn(move || {
            let (_stream, _) = server.accept().unwrap();
            thread::sleep(Duration::from_millis(500));
        });
        let timed_out = tauri::async_runtime::block_on(execute_request(
            rewrite_request(endpoint_for(&listener), LocalModelRuntime::Ollama),
            Cancellation::default(),
            Duration::from_millis(50),
        ));
        assert_eq!(timed_out.err(), Some(LocalModelError::TimedOut));
        stalled.join().unwrap();

        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let server = listener.try_clone().unwrap();
        let stalled = thread::spawn(move || {
            let (_stream, _) = server.accept().unwrap();
            thread::sleep(Duration::from_millis(500));
        });
        let cancellation = Cancellation::default();
        let cancel_from_thread = cancellation.clone();
        let canceller = thread::spawn(move || {
            thread::sleep(Duration::from_millis(25));
            cancel_from_thread.cancel();
        });
        let cancelled = tauri::async_runtime::block_on(execute_request(
            rewrite_request(endpoint_for(&listener), LocalModelRuntime::Ollama),
            cancellation,
            Duration::from_secs(2),
        ));
        assert_eq!(cancelled.err(), Some(LocalModelError::Cancelled));
        canceller.join().unwrap();
        stalled.join().unwrap();
    }

    #[test]
    fn errors_and_public_serialized_shape_are_content_free_except_success_text() {
        let canary = "SECRET_PROMPT_CANARY";
        let mut request = rewrite_request(
            "http://example.com:11434".to_owned(),
            LocalModelRuntime::Ollama,
        );
        request.job = LocalModelJob::Rewrite {
            action: RewriteAction::Enhance,
            prompt: canary.to_owned(),
        };
        let error = tauri::async_runtime::block_on(execute_request(
            request,
            Cancellation::default(),
            Duration::from_millis(100),
        ))
        .err()
        .unwrap();
        assert!(!error.code().contains(canary));
        assert_eq!(error.code(), "local_model_non_loopback_endpoint");

        for output in [
            format!(
                r#"{{"message":{{"content":"{}"}}}}"#,
                "x".repeat(MAX_PROMPT_BYTES + 1)
            ),
            r#"{"message":{"content":"unsafe\u001b[31m"}}"#.to_owned(),
            r#"{"message":{"content":""}}"#.to_owned(),
        ] {
            assert!(parse_response(LocalModelRuntime::Ollama, output.as_bytes()).is_err());
        }

        assert_eq!(
            parse_response(
                LocalModelRuntime::Ollama,
                br#"{"message":{"content":"First\r\nSecond"}}"#,
            )
            .unwrap(),
            "First\nSecond",
        );
    }

    #[test]
    fn duplicate_registration_preserves_and_cancels_the_original_request() {
        let state = LocalModelState::default();
        let original = Cancellation::default();
        let impostor = Cancellation::default();
        let request_id = "018f47ec-7d2a-4bf8-a7f0-f2b45c7c9101";

        assert!(
            !state
                .register(request_id.to_owned(), original.clone())
                .unwrap()
        );
        assert_eq!(
            state.register(request_id.to_owned(), impostor.clone()),
            Err(LocalModelError::DuplicateRequest),
        );
        assert_eq!(state.cancel(request_id), Ok(true));
        assert!(original.is_cancelled());
        assert!(!impostor.is_cancelled());
    }

    #[test]
    fn native_session_opt_in_defaults_off_and_disabling_cancels_active_work() {
        let state = LocalModelState::default();
        assert_eq!(state.is_enabled(), Ok(false));
        assert_eq!(state.set_enabled(true), Ok(()));
        assert_eq!(state.is_enabled(), Ok(true));

        let cancellation = Cancellation::default();
        state
            .register(
                "018f47ec-7d2a-4bf8-a7f0-f2b45c7c9101".to_owned(),
                cancellation.clone(),
            )
            .unwrap();
        assert_eq!(state.set_enabled(false), Ok(()));
        assert!(cancellation.is_cancelled());
        assert_eq!(state.is_enabled(), Ok(false));
    }

    #[test]
    fn cancel_before_registration_prevents_network_work_from_starting() {
        let state = LocalModelState::default();
        let cancellation = Cancellation::default();
        let request_id = "018f47ec-7d2a-4bf8-a7f0-f2b45c7c9101";

        assert_eq!(state.cancel(request_id), Ok(true));
        assert_eq!(
            state.register(request_id.to_owned(), cancellation.clone()),
            Ok(true),
        );
        assert!(cancellation.is_cancelled());
        let inner = state.inner.lock().unwrap();
        assert!(inner.active.is_empty());
        assert!(inner.pending_cancellations.is_empty());
    }

    #[test]
    fn cancellation_state_is_retained_for_late_and_multiple_waiters() {
        let cancellation = Cancellation::default();
        let second_waiter = cancellation.clone();
        cancellation.cancel();

        tauri::async_runtime::block_on(async {
            tokio::time::timeout(Duration::from_millis(50), cancellation.cancelled())
                .await
                .unwrap();
            tokio::time::timeout(Duration::from_millis(50), second_waiter.cancelled())
                .await
                .unwrap();
        });
    }

    #[test]
    fn pre_registration_cancellation_tombstones_are_strictly_bounded() {
        let state = LocalModelState::default();
        for index in 0..(MAX_PENDING_CANCELLATIONS + 5) {
            let request_id = format!("request-id-{index:016}");
            assert_eq!(state.cancel(&request_id), Ok(true));
        }
        let inner = state.inner.lock().unwrap();
        assert_eq!(inner.pending_cancellations.len(), MAX_PENDING_CANCELLATIONS);
        assert!(inner.active.is_empty());
    }
}
