use std::{
    env,
    io::{Read, Write},
    net::{IpAddr, SocketAddr, TcpStream},
    time::{Duration, Instant},
};

use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use hmac::{Hmac, Mac};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use zeroize::Zeroize;

type HmacSha256 = Hmac<Sha256>;

pub(crate) const MAX_AUDIO_BYTES: usize = 4 * 1024 * 1024;
pub(crate) const MAX_DURATION_MS: u64 = 60_000;
const MAX_TRANSCRIPT_BYTES: usize = 10_000;
const MAX_HTTP_RESPONSE_BYTES: usize = 64 * 1024;
const CONNECT_TIMEOUT: Duration = Duration::from_millis(750);
const STATUS_CALL_TIMEOUT: Duration = Duration::from_secs(5);
const TRANSCRIPTION_CALL_TIMEOUT: Duration = Duration::from_secs(20);

const ENABLED_ENV: &str = "MEASURABLY_LOCAL_VOICE_ENABLED";
const ENDPOINT_ENV: &str = "MEASURABLY_LOCAL_VOICE_ENDPOINT";
const MODEL_ENV: &str = "MEASURABLY_LOCAL_VOICE_MODEL";
const TOKEN_ENV: &str = "MEASURABLY_LOCAL_VOICE_TOKEN";

const ALLOWED_MIME_TYPES: &[&str] = &[
    "audio/webm",
    "audio/webm;codecs=opus",
    "audio/ogg",
    "audio/ogg;codecs=opus",
    "audio/mp4",
];

#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct VoiceRuntimeStatus {
    schema_version: &'static str,
    state: &'static str,
    runtime: &'static str,
    code: &'static str,
    max_audio_bytes: usize,
    max_duration_ms: u64,
    supported_mime_types: Vec<String>,
}

impl VoiceRuntimeStatus {
    fn ready(
        max_audio_bytes: usize,
        max_duration_ms: u64,
        supported_mime_types: Vec<String>,
    ) -> Self {
        Self {
            schema_version: "local-voice.status.1",
            state: "ready",
            runtime: "local_model",
            code: "ready",
            max_audio_bytes: max_audio_bytes.min(MAX_AUDIO_BYTES),
            max_duration_ms: max_duration_ms.min(MAX_DURATION_MS),
            supported_mime_types,
        }
    }

    fn unavailable(code: &'static str) -> Self {
        Self {
            schema_version: "local-voice.status.1",
            state: "unavailable",
            runtime: "none",
            code,
            max_audio_bytes: MAX_AUDIO_BYTES,
            max_duration_ms: MAX_DURATION_MS,
            supported_mime_types: Vec::new(),
        }
    }
}

pub(crate) fn worker_failure_status() -> VoiceRuntimeStatus {
    VoiceRuntimeStatus::unavailable("runtime_unreachable")
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct VoiceTranscriptionRequest {
    schema_version: String,
    pub(crate) audio: Vec<u8>,
    mime_type: String,
    locale: String,
}

#[derive(Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct VoiceTranscription {
    schema_version: &'static str,
    transcript: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct RuntimeStatusResponse {
    schema_version: String,
    capability: String,
    max_audio_bytes: usize,
    max_duration_ms: u64,
    supported_mime_types: Vec<String>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct RuntimeTranscriptResponse {
    schema_version: String,
    text: String,
}

struct VoiceRuntimeConfig {
    address: SocketAddr,
    path_prefix: String,
    model: String,
    token: String,
}

impl Drop for VoiceRuntimeConfig {
    fn drop(&mut self) {
        self.token.zeroize();
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum ConfigState {
    Disabled,
    Invalid,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum RuntimeQueryError {
    Unreachable,
    Incompatible,
    TimedOut,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum TransportError {
    Unreachable,
    Incompatible,
    TimedOut,
}

struct CallDeadline(Instant);

impl CallDeadline {
    fn new(duration: Duration) -> Self {
        Self(Instant::now() + duration)
    }

    fn remaining(&self) -> Result<Duration, TransportError> {
        let remaining = self.0.saturating_duration_since(Instant::now());
        if remaining.is_zero() {
            Err(TransportError::TimedOut)
        } else {
            Ok(remaining)
        }
    }
}

struct HttpResponse {
    body: Vec<u8>,
    authentication: String,
}

fn parse_endpoint(endpoint: &str) -> Result<(SocketAddr, String), ConfigState> {
    let rest = endpoint
        .strip_prefix("http://")
        .ok_or(ConfigState::Invalid)?;
    if rest.is_empty() || rest.contains(['?', '#', '\\', '%']) || rest.chars().any(char::is_control)
    {
        return Err(ConfigState::Invalid);
    }
    let (authority, raw_path) = rest.split_once('/').unwrap_or((rest, ""));
    let address: SocketAddr = authority.parse().map_err(|_| ConfigState::Invalid)?;
    if !matches!(address.ip(), IpAddr::V4(ip) if ip.is_loopback())
        && !matches!(address.ip(), IpAddr::V6(ip) if ip.is_loopback())
    {
        return Err(ConfigState::Invalid);
    }
    if raw_path.split('/').any(|part| part == ".." || part == ".")
        || !raw_path
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'/' | b'.' | b'_' | b'-'))
    {
        return Err(ConfigState::Invalid);
    }
    let path_prefix = raw_path.trim_matches('/');
    Ok((
        address,
        if path_prefix.is_empty() {
            String::new()
        } else {
            format!("/{path_prefix}")
        },
    ))
}

fn safe_header_value(value: &str, maximum_length: usize) -> bool {
    !value.is_empty()
        && value.len() <= maximum_length
        && value
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'.' | b'_' | b'-' | b'/'))
}

fn config_from_values(
    enabled: Option<&str>,
    endpoint: Option<&str>,
    model: Option<&str>,
    token: Option<&str>,
) -> Result<VoiceRuntimeConfig, ConfigState> {
    match enabled {
        None | Some("") | Some("0") => return Err(ConfigState::Disabled),
        Some("1") => {}
        Some(_) => return Err(ConfigState::Invalid),
    }
    let (address, path_prefix) = parse_endpoint(endpoint.ok_or(ConfigState::Invalid)?)?;
    let model = model.ok_or(ConfigState::Invalid)?;
    let token = token.ok_or(ConfigState::Invalid)?;
    if !safe_header_value(model, 128)
        || token.len() < 32
        || token.len() > 256
        || !token
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b'.'))
    {
        return Err(ConfigState::Invalid);
    }
    Ok(VoiceRuntimeConfig {
        address,
        path_prefix,
        model: model.to_owned(),
        token: token.to_owned(),
    })
}

fn load_config() -> Result<VoiceRuntimeConfig, ConfigState> {
    let enabled = env::var(ENABLED_ENV).ok();
    let endpoint = env::var(ENDPOINT_ENV).ok();
    let model = env::var(MODEL_ENV).ok();
    let token = env::var(TOKEN_ENV).ok();
    let state = config_from_values(
        enabled.as_deref(),
        endpoint.as_deref(),
        model.as_deref(),
        token.as_deref(),
    );
    // `env::var` necessarily allocates a process-local copy. Clear that copy
    // after building the short-lived request configuration.
    if let Some(mut token) = token {
        token.zeroize();
    }
    state
}

fn request_path(config: &VoiceRuntimeConfig, suffix: &str) -> String {
    format!("{}{suffix}", config.path_prefix)
}

fn connect(
    config: &VoiceRuntimeConfig,
    deadline: &CallDeadline,
) -> Result<TcpStream, TransportError> {
    let timeout = deadline.remaining()?.min(CONNECT_TIMEOUT);
    TcpStream::connect_timeout(&config.address, timeout).map_err(|_| {
        if deadline.remaining().is_err() {
            TransportError::TimedOut
        } else {
            TransportError::Unreachable
        }
    })
}

fn write_before_deadline(
    stream: &mut TcpStream,
    mut bytes: &[u8],
    deadline: &CallDeadline,
) -> Result<(), TransportError> {
    while !bytes.is_empty() {
        let remaining = deadline.remaining()?;
        stream
            .set_write_timeout(Some(remaining))
            .map_err(|_| TransportError::Unreachable)?;
        match stream.write(bytes) {
            Ok(0) => return Err(TransportError::Unreachable),
            Ok(written) => bytes = &bytes[written..],
            Err(_) if deadline.remaining().is_err() => return Err(TransportError::TimedOut),
            Err(_) => return Err(TransportError::Unreachable),
        }
    }
    Ok(())
}

fn read_http_response(
    stream: &mut TcpStream,
    deadline: &CallDeadline,
) -> Result<HttpResponse, TransportError> {
    let mut response = Vec::new();
    let mut chunk = [0_u8; 8 * 1024];
    loop {
        let remaining = match deadline.remaining() {
            Ok(remaining) => remaining,
            Err(error) => {
                response.zeroize();
                return Err(error);
            }
        };
        if stream.set_read_timeout(Some(remaining)).is_err() {
            response.zeroize();
            return Err(TransportError::Unreachable);
        }
        let count = match stream.read(&mut chunk) {
            Ok(0) => break,
            Ok(count) => count,
            Err(_) if deadline.remaining().is_err() => {
                response.zeroize();
                return Err(TransportError::TimedOut);
            }
            Err(_) => {
                response.zeroize();
                return Err(TransportError::Unreachable);
            }
        };
        if response.len().saturating_add(count) > MAX_HTTP_RESPONSE_BYTES {
            response.zeroize();
            return Err(TransportError::Incompatible);
        }
        response.extend_from_slice(&chunk[..count]);
    }
    let result = (|| {
        let split = response
            .windows(4)
            .position(|window| window == b"\r\n\r\n")
            .ok_or(TransportError::Incompatible)?;
        let headers =
            std::str::from_utf8(&response[..split]).map_err(|_| TransportError::Incompatible)?;
        let mut lines = headers.split("\r\n");
        let status = lines.next().ok_or(TransportError::Incompatible)?;
        if status != "HTTP/1.1 200 OK" && status != "HTTP/1.0 200 OK" {
            return Err(TransportError::Incompatible);
        }
        let mut content_length = None;
        let mut content_type = None;
        let mut authentication = None;
        for line in lines {
            let (name, value) = line.split_once(':').ok_or(TransportError::Incompatible)?;
            if name.eq_ignore_ascii_case("transfer-encoding") {
                return Err(TransportError::Incompatible);
            }
            if name.eq_ignore_ascii_case("content-length") {
                if content_length.is_some() {
                    return Err(TransportError::Incompatible);
                }
                content_length = Some(
                    value
                        .trim()
                        .parse::<usize>()
                        .map_err(|_| TransportError::Incompatible)?,
                );
            }
            if name.eq_ignore_ascii_case("content-type") {
                if content_type.is_some() {
                    return Err(TransportError::Incompatible);
                }
                content_type = Some(value.trim());
            }
            if name.eq_ignore_ascii_case("x-measurably-authentication") {
                if authentication.is_some() {
                    return Err(TransportError::Incompatible);
                }
                authentication = Some(value.trim());
            }
        }
        if content_type != Some("application/json") {
            return Err(TransportError::Incompatible);
        }
        let body = &response[split + 4..];
        if content_length != Some(body.len()) {
            return Err(TransportError::Incompatible);
        }
        let authentication = authentication.ok_or(TransportError::Incompatible)?;
        if authentication.len() > 128
            || !authentication
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_'))
        {
            return Err(TransportError::Incompatible);
        }
        Ok(HttpResponse {
            body: body.to_vec(),
            authentication: authentication.to_owned(),
        })
    })();
    response.zeroize();
    result
}

fn append_mac_field(mac: &mut HmacSha256, value: &[u8]) {
    mac.update(&(value.len() as u64).to_be_bytes());
    mac.update(value);
}

fn body_digest(body: &[u8]) -> [u8; 32] {
    Sha256::digest(body).into()
}

fn request_authentication(
    token: &str,
    nonce: &[u8; 32],
    method: &str,
    path: &str,
    headers: &[(&str, &str)],
    body: &[u8],
) -> Result<String, ()> {
    let mut mac = HmacSha256::new_from_slice(token.as_bytes()).map_err(|_| ())?;
    append_mac_field(&mut mac, b"measurably-local-voice-request.1");
    append_mac_field(&mut mac, nonce);
    append_mac_field(&mut mac, method.as_bytes());
    append_mac_field(&mut mac, path.as_bytes());
    for (name, value) in headers {
        append_mac_field(&mut mac, name.as_bytes());
        append_mac_field(&mut mac, value.as_bytes());
    }
    append_mac_field(&mut mac, &body_digest(body));
    Ok(URL_SAFE_NO_PAD.encode(mac.finalize().into_bytes()))
}

fn verify_response_authentication(
    token: &str,
    nonce: &[u8; 32],
    response: &mut HttpResponse,
) -> Result<(), ()> {
    let result = (|| {
        let supplied = URL_SAFE_NO_PAD
            .decode(response.authentication.as_bytes())
            .map_err(|_| ())?;
        let mut mac = HmacSha256::new_from_slice(token.as_bytes()).map_err(|_| ())?;
        append_mac_field(&mut mac, b"measurably-local-voice-response.1");
        append_mac_field(&mut mac, nonce);
        append_mac_field(&mut mac, &body_digest(&response.body));
        mac.verify_slice(&supplied).map_err(|_| ())
    })();
    if result.is_err() {
        response.body.zeroize();
    }
    result
}

#[cfg(test)]
fn response_authentication(token: &str, nonce: &[u8; 32], body: &[u8]) -> String {
    let mut mac = HmacSha256::new_from_slice(token.as_bytes()).unwrap();
    append_mac_field(&mut mac, b"measurably-local-voice-response.1");
    append_mac_field(&mut mac, nonce);
    append_mac_field(&mut mac, &body_digest(body));
    URL_SAFE_NO_PAD.encode(mac.finalize().into_bytes())
}

fn write_request(
    stream: &mut TcpStream,
    config: &VoiceRuntimeConfig,
    method: &str,
    path: &str,
    headers: &[(&str, &str)],
    body: &[u8],
    deadline: &CallDeadline,
) -> Result<[u8; 32], TransportError> {
    let mut nonce = [0_u8; 32];
    getrandom::fill(&mut nonce).map_err(|_| TransportError::Unreachable)?;
    let encoded_nonce = URL_SAFE_NO_PAD.encode(nonce);
    let authentication = request_authentication(&config.token, &nonce, method, path, headers, body)
        .map_err(|_| TransportError::Unreachable)?;
    let mut request_headers = format!(
        "{method} {path} HTTP/1.1\r\nHost: {}\r\nX-Measurably-Nonce: {encoded_nonce}\r\nX-Measurably-Authentication: {authentication}\r\nConnection: close\r\nContent-Length: {}\r\n",
        config.address,
        body.len()
    );
    for (name, value) in headers {
        request_headers.push_str(name);
        request_headers.push_str(": ");
        request_headers.push_str(value);
        request_headers.push_str("\r\n");
    }
    request_headers.push_str("\r\n");
    let header_result = write_before_deadline(stream, request_headers.as_bytes(), deadline);
    request_headers.zeroize();
    header_result?;
    write_before_deadline(stream, body, deadline)?;
    stream.flush().map_err(|_| {
        if deadline.remaining().is_err() {
            TransportError::TimedOut
        } else {
            TransportError::Unreachable
        }
    })?;
    Ok(nonce)
}

fn query_runtime_status(
    config: &VoiceRuntimeConfig,
) -> Result<VoiceRuntimeStatus, RuntimeQueryError> {
    let deadline = CallDeadline::new(STATUS_CALL_TIMEOUT);
    let mut stream = connect(config, &deadline).map_err(map_query_transport_error)?;
    let nonce = write_request(
        &mut stream,
        config,
        "GET",
        &request_path(config, "/v1/measurably/voice/status"),
        &[],
        &[],
        &deadline,
    )
    .map_err(map_query_transport_error)?;
    let mut response =
        read_http_response(&mut stream, &deadline).map_err(map_query_transport_error)?;
    verify_response_authentication(&config.token, &nonce, &mut response)
        .map_err(|_| RuntimeQueryError::Incompatible)?;
    let parsed = serde_json::from_slice(&response.body);
    response.body.zeroize();
    let status: RuntimeStatusResponse = parsed.map_err(|_| RuntimeQueryError::Incompatible)?;
    if status.schema_version != "local-voice.runtime.1"
        || status.capability != "transcribe"
        || status.max_audio_bytes == 0
        || status.max_duration_ms == 0
        || !status
            .supported_mime_types
            .iter()
            .any(|mime| ALLOWED_MIME_TYPES.contains(&mime.as_str()))
    {
        return Err(RuntimeQueryError::Incompatible);
    }
    let supported_mime_types = ALLOWED_MIME_TYPES
        .iter()
        .filter(|mime| {
            status
                .supported_mime_types
                .iter()
                .any(|supported| supported == **mime)
        })
        .map(|mime| (*mime).to_owned())
        .collect();
    Ok(VoiceRuntimeStatus::ready(
        status.max_audio_bytes,
        status.max_duration_ms,
        supported_mime_types,
    ))
}

fn map_query_transport_error(error: TransportError) -> RuntimeQueryError {
    match error {
        TransportError::Unreachable => RuntimeQueryError::Unreachable,
        TransportError::Incompatible => RuntimeQueryError::Incompatible,
        TransportError::TimedOut => RuntimeQueryError::TimedOut,
    }
}

pub(crate) fn runtime_status() -> VoiceRuntimeStatus {
    match load_config() {
        Err(ConfigState::Disabled) => VoiceRuntimeStatus::unavailable("disabled"),
        Err(ConfigState::Invalid) => VoiceRuntimeStatus::unavailable("invalid_config"),
        Ok(config) => match query_runtime_status(&config) {
            Ok(status) => status,
            Err(RuntimeQueryError::Unreachable) => {
                VoiceRuntimeStatus::unavailable("runtime_unreachable")
            }
            Err(RuntimeQueryError::Incompatible) => {
                VoiceRuntimeStatus::unavailable("runtime_incompatible")
            }
            Err(RuntimeQueryError::TimedOut) => {
                VoiceRuntimeStatus::unavailable("runtime_unreachable")
            }
        },
    }
}

fn valid_locale(locale: &str) -> bool {
    !locale.is_empty()
        && locale.len() <= 35
        && locale
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-')
}

fn contains_unsafe_transcript_controls(value: &str) -> bool {
    value.chars().any(|character| {
        let code = character as u32;
        (code <= 0x08)
            || matches!(code, 0x0b | 0x0c)
            || (0x0e..=0x1f).contains(&code)
            || (0x7f..=0x9f).contains(&code)
            || (0x202a..=0x202e).contains(&code)
            || (0x2066..=0x2069).contains(&code)
    })
}

fn transcribe_with(
    config: &VoiceRuntimeConfig,
    request: &VoiceTranscriptionRequest,
) -> Result<VoiceTranscription, &'static str> {
    if request.schema_version != "local-voice.transcribe.1"
        || request.audio.is_empty()
        || request.audio.len() > MAX_AUDIO_BYTES
        || !ALLOWED_MIME_TYPES.contains(&request.mime_type.as_str())
        || !valid_locale(&request.locale)
    {
        return Err("invalid_voice_request");
    }
    let deadline = CallDeadline::new(TRANSCRIPTION_CALL_TIMEOUT);
    let mut stream = connect(config, &deadline).map_err(transport_error_code)?;
    let nonce = write_request(
        &mut stream,
        config,
        "POST",
        &request_path(config, "/v1/measurably/voice/transcriptions"),
        &[
            ("Content-Type", request.mime_type.as_str()),
            ("X-Measurably-Locale", request.locale.as_str()),
            ("X-Measurably-Model", config.model.as_str()),
        ],
        &request.audio,
        &deadline,
    )
    .map_err(transport_error_code)?;
    let mut response = read_http_response(&mut stream, &deadline).map_err(transport_error_code)?;
    verify_response_authentication(&config.token, &nonce, &mut response)
        .map_err(|_| "runtime_incompatible")?;
    let parsed = serde_json::from_slice(&response.body);
    response.body.zeroize();
    let mut response: RuntimeTranscriptResponse = parsed.map_err(|_| "runtime_incompatible")?;
    if response.schema_version != "local-voice.transcript.1" {
        response.text.zeroize();
        return Err("runtime_incompatible");
    }
    let trimmed = response.text.trim();
    if trimmed.is_empty() {
        response.text.zeroize();
        return Err("empty_audio");
    }
    if trimmed.len() > MAX_TRANSCRIPT_BYTES {
        response.text.zeroize();
        return Err("transcript_too_large");
    }
    if contains_unsafe_transcript_controls(trimmed) {
        response.text.zeroize();
        return Err("unsafe_transcript");
    }
    let transcript = trimmed.to_owned();
    response.text.zeroize();
    Ok(VoiceTranscription {
        schema_version: "local-voice.transcript.1",
        transcript,
    })
}

fn transport_error_code(error: TransportError) -> &'static str {
    match error {
        TransportError::Unreachable => "runtime_unreachable",
        TransportError::Incompatible => "runtime_incompatible",
        TransportError::TimedOut => "runtime_timeout",
    }
}

pub(crate) fn transcribe_from_env(
    mut request: VoiceTranscriptionRequest,
) -> Result<VoiceTranscription, String> {
    let result = match load_config() {
        Err(ConfigState::Disabled) => Err("disabled"),
        Err(ConfigState::Invalid) => Err("invalid_config"),
        Ok(config) => transcribe_with(&config, &request),
    };
    request.audio.zeroize();
    result.map_err(str::to_owned)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{net::TcpListener, thread};

    const TEST_TOKEN: &str = "a_secure_local_test_token_1234567890";

    fn config(address: SocketAddr) -> VoiceRuntimeConfig {
        VoiceRuntimeConfig {
            address,
            path_prefix: "/runtime".to_owned(),
            model: "tiny.en".to_owned(),
            token: TEST_TOKEN.to_owned(),
        }
    }

    fn spawn_response(response_body: &'static str) -> (SocketAddr, thread::JoinHandle<Vec<u8>>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap();
        let server = thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let mut request = Vec::new();
            let mut buffer = [0_u8; 4096];
            loop {
                let count = stream.read(&mut buffer).unwrap();
                if count == 0 {
                    break;
                }
                request.extend_from_slice(&buffer[..count]);
                let header_end = request.windows(4).position(|window| window == b"\r\n\r\n");
                if let Some(header_end) = header_end {
                    let header = std::str::from_utf8(&request[..header_end]).unwrap();
                    let content_length = header
                        .lines()
                        .find_map(|line| {
                            line.strip_prefix("Content-Length: ")
                                .and_then(|value| value.parse::<usize>().ok())
                        })
                        .unwrap();
                    if request.len() >= header_end + 4 + content_length {
                        break;
                    }
                }
            }
            let headers_end = request
                .windows(4)
                .position(|window| window == b"\r\n\r\n")
                .unwrap();
            let headers = std::str::from_utf8(&request[..headers_end]).unwrap();
            let encoded_nonce = headers
                .lines()
                .find_map(|line| line.strip_prefix("X-Measurably-Nonce: "))
                .unwrap();
            let nonce: [u8; 32] = URL_SAFE_NO_PAD
                .decode(encoded_nonce)
                .unwrap()
                .try_into()
                .unwrap();
            let response_authentication =
                response_authentication(TEST_TOKEN, &nonce, response_body.as_bytes());
            write!(
                stream,
                "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nX-Measurably-Authentication: {response_authentication}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                response_body.len(),
                response_body
            )
            .unwrap();
            request
        });
        (address, server)
    }

    #[test]
    fn requires_explicit_authenticated_loopback_configuration() {
        assert!(matches!(
            config_from_values(None, None, None, None),
            Err(ConfigState::Disabled)
        ));
        assert!(matches!(
            config_from_values(
                Some("1"),
                Some("http://192.168.1.20:8080"),
                Some("tiny.en"),
                Some("a_secure_local_test_token_1234567890")
            ),
            Err(ConfigState::Invalid)
        ));
        assert!(matches!(
            config_from_values(
                Some("1"),
                Some("https://127.0.0.1:8080"),
                Some("tiny.en"),
                Some("a_secure_local_test_token_1234567890")
            ),
            Err(ConfigState::Invalid)
        ));
        assert!(
            config_from_values(
                Some("1"),
                Some("http://[::1]:8080/voice"),
                Some("tiny.en"),
                Some("a_secure_local_test_token_1234567890")
            )
            .is_ok()
        );
    }

    #[test]
    fn status_contract_is_bounded_and_content_free() {
        let body = r#"{"schema_version":"local-voice.runtime.1","capability":"transcribe","max_audio_bytes":99999999,"max_duration_ms":999999,"supported_mime_types":["audio/webm;codecs=opus"]}"#;
        let (address, server) = spawn_response(body);
        let status = query_runtime_status(&config(address)).unwrap();
        let request = server.join().unwrap();

        assert_eq!(
            status,
            VoiceRuntimeStatus::ready(
                MAX_AUDIO_BYTES,
                MAX_DURATION_MS,
                vec!["audio/webm;codecs=opus".to_owned()]
            )
        );
        let request = String::from_utf8(request).unwrap();
        assert!(request.starts_with("GET /runtime/v1/measurably/voice/status HTTP/1.1\r\n"));
        assert!(request.contains("X-Measurably-Nonce: "));
        assert!(request.contains("X-Measurably-Authentication: "));
        assert!(!request.contains(TEST_TOKEN));
        assert!(!serde_json::to_string(&status).unwrap().contains("token"));
    }

    #[test]
    fn transcription_uses_raw_bounded_audio_and_exact_contract() {
        let body =
            r#"{"schema_version":"local-voice.transcript.1","text":"Draft a release checklist."}"#;
        let (address, server) = spawn_response(body);
        let request = VoiceTranscriptionRequest {
            schema_version: "local-voice.transcribe.1".to_owned(),
            audio: vec![1, 2, 3, 4],
            mime_type: "audio/webm;codecs=opus".to_owned(),
            locale: "en-US".to_owned(),
        };
        let transcript = transcribe_with(&config(address), &request).unwrap();
        let wire = server.join().unwrap();

        assert_eq!(transcript.transcript, "Draft a release checklist.");
        assert!(wire.ends_with(&[1, 2, 3, 4]));
        let headers = String::from_utf8_lossy(&wire[..wire.len() - 4]);
        assert!(headers.contains("X-Measurably-Model: tiny.en"));
        assert!(headers.contains("X-Measurably-Locale: en-US"));
    }

    #[test]
    fn invalid_audio_and_unsafe_runtime_text_fail_closed() {
        let request = VoiceTranscriptionRequest {
            schema_version: "local-voice.transcribe.1".to_owned(),
            audio: Vec::new(),
            mime_type: "audio/webm".to_owned(),
            locale: "en-US".to_owned(),
        };
        let unreachable: SocketAddr = "127.0.0.1:9".parse().unwrap();
        assert!(matches!(
            transcribe_with(&config(unreachable), &request),
            Err("invalid_voice_request")
        ));

        let body = r#"{"schema_version":"local-voice.transcript.1","text":"safe\u202eevil"}"#;
        let (address, server) = spawn_response(body);
        let request = VoiceTranscriptionRequest {
            schema_version: "local-voice.transcribe.1".to_owned(),
            audio: vec![1],
            mime_type: "audio/webm".to_owned(),
            locale: "en-US".to_owned(),
        };
        assert!(matches!(
            transcribe_with(&config(address), &request),
            Err("unsafe_transcript")
        ));
        server.join().unwrap();
    }

    #[test]
    fn public_failures_never_echo_runtime_or_content_details() {
        let secret = "a_secure_local_test_token_1234567890";
        let endpoint = "http://127.0.0.1:9";
        let request = VoiceTranscriptionRequest {
            schema_version: "local-voice.transcribe.1".to_owned(),
            audio: vec![115, 101, 99, 114, 101, 116],
            mime_type: "audio/webm".to_owned(),
            locale: "en-US".to_owned(),
        };
        let config =
            config_from_values(Some("1"), Some(endpoint), Some("tiny.en"), Some(secret)).unwrap();
        let error = transcribe_with(&config, &request).err().unwrap();

        assert_eq!(error, "runtime_unreachable");
        for prohibited in [secret, endpoint, "secret", "tiny.en"] {
            assert!(!error.contains(prohibited));
        }
        let status = VoiceRuntimeStatus::unavailable("runtime_unreachable");
        let encoded = serde_json::to_string(&status).unwrap();
        for prohibited in [secret, endpoint, "secret", "tiny.en", "transcript"] {
            assert!(!encoded.contains(prohibited));
        }
    }

    #[test]
    fn authentication_has_cross_runtime_known_vectors() {
        let nonce = [0x11; 32];
        let request = request_authentication(
            TEST_TOKEN,
            &nonce,
            "POST",
            "/v1/measurably/voice/transcriptions",
            &[
                ("Content-Type", "audio/webm"),
                ("X-Measurably-Locale", "en-US"),
                ("X-Measurably-Model", "tiny.en"),
            ],
            &[1, 2, 3, 4],
        )
        .unwrap();
        assert_eq!(request, "oxV7F_W9Kpf1FfSxF4EI8frowCsIxnFmhU83piaH9dc");

        let body = br#"{"schema_version":"local-voice.transcript.1","text":"hello"}"#;
        assert_eq!(
            response_authentication(TEST_TOKEN, &nonce, body),
            "tFBHYXdh2GtzVWm0oJMwQyGpiMJ-Ge5EsoGSlOObBpI"
        );
    }

    #[test]
    fn response_deadline_is_total_even_when_the_peer_keeps_making_progress() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap();
        let server = thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            for byte in b"HTTP/1.1 200 OK\r\n" {
                if stream.write_all(&[*byte]).is_err() {
                    break;
                }
                thread::sleep(Duration::from_millis(20));
            }
        });

        let started = Instant::now();
        let mut stream = TcpStream::connect(address).unwrap();
        let result = read_http_response(&mut stream, &CallDeadline::new(Duration::from_millis(70)));
        drop(stream);
        server.join().unwrap();

        assert!(matches!(result, Err(TransportError::TimedOut)));
        assert!(started.elapsed() < Duration::from_secs(1));
    }
}
