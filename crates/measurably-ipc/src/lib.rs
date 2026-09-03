//! Bounded, content-free protocol for the persistent local agent.
//!
//! Transport selection and secret ownership deliberately live outside this
//! crate. [`AGENT_IPC_PROTOCOL_VERSION`] remains the health-only v1 contract.
//! The separately versioned v2 contract adds capability-scoped transient prompt
//! evaluation and content-free derived history without allowing an adapter to
//! submit an authoritative score or durable event.

mod v2;

pub use v2::*;

use std::io::{Read, Write};

use base64::{Engine as _, engine::general_purpose::URL_SAFE_NO_PAD};
use hmac::{Hmac, Mac};
use measurably_contracts::validate_adapter_identity;
use serde::{Deserialize, Serialize};
use sha2::Sha256;
use thiserror::Error;
use zeroize::Zeroize;

type HmacSha256 = Hmac<Sha256>;

pub const AGENT_IPC_PROTOCOL_VERSION: &str = "agent-ipc.1";
pub const MAX_FRAME_BYTES: usize = 64 * 1024;
pub const AUTH_VALUE_BYTES: usize = 32;
pub const MAX_AUTH_VALUE_BYTES: usize = 128;
pub const MAX_REQUESTS_PER_CONNECTION: u16 = 16;
pub const CHALLENGE_TTL_MS: u64 = 30_000;
const CLIENT_AUTH_DOMAIN: &[u8] = b"measurably.agent-ipc.1.client";
const SERVER_AUTH_DOMAIN: &[u8] = b"measurably.agent-ipc.1.server";

#[derive(Deserialize, Serialize)]
#[serde(tag = "type", rename_all = "snake_case", deny_unknown_fields)]
pub enum ClientMessage {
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
    },
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
#[serde(tag = "type", rename_all = "snake_case", deny_unknown_fields)]
pub enum ServerMessage {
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
        max_frame_bytes: usize,
        max_requests_per_connection: u16,
        next_sequence: u64,
    },
    Health {
        encrypted_store: ComponentStatus,
        adapter_authentication: ComponentStatus,
        next_sequence: u64,
    },
    Error {
        code: ErrorCode,
    },
}

#[derive(Debug, Clone, Copy, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum ComponentStatus {
    Ready,
}

#[derive(Debug, Clone, Copy, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum ErrorCode {
    InvalidFrame,
    PayloadTooLarge,
    UnsupportedContract,
    UnauthenticatedAdapter,
    HandshakeFailed,
    ChallengeExpired,
    ReplayDetected,
    SessionLimitReached,
    CoreUnavailable,
}

pub struct AuthenticationBinding<'a> {
    pub challenge_id: &'a str,
    pub challenge: &'a str,
    pub client_nonce: &'a str,
    pub adapter_id: &'a str,
    pub adapter_version: &'a str,
}

pub fn create_authentication_proof(
    secret: &[u8; AUTH_VALUE_BYTES],
    binding: &AuthenticationBinding<'_>,
) -> Result<String, IpcError> {
    create_role_proof(secret, CLIENT_AUTH_DOMAIN, binding)
}

pub fn verify_authentication_proof(
    secret: &[u8; AUTH_VALUE_BYTES],
    binding: &AuthenticationBinding<'_>,
    encoded_proof: &str,
) -> Result<(), IpcError> {
    verify_role_proof(secret, CLIENT_AUTH_DOMAIN, binding, encoded_proof)
}

pub fn create_server_authentication_proof(
    secret: &[u8; AUTH_VALUE_BYTES],
    binding: &AuthenticationBinding<'_>,
) -> Result<String, IpcError> {
    create_role_proof(secret, SERVER_AUTH_DOMAIN, binding)
}

pub fn verify_server_authentication_proof(
    secret: &[u8; AUTH_VALUE_BYTES],
    binding: &AuthenticationBinding<'_>,
    encoded_proof: &str,
) -> Result<(), IpcError> {
    verify_role_proof(secret, SERVER_AUTH_DOMAIN, binding, encoded_proof)
}

/// Observable phases for the health-only client without exposing any
/// authentication or connection material.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AgentIpcClientPhase {
    Ready,
    AwaitingChallenge,
    AwaitingAuthentication,
    Authenticated,
    AwaitingHealth,
    Closed,
}

enum AgentIpcClientState {
    Ready,
    AwaitingChallenge {
        client_nonce: String,
    },
    AwaitingAuthentication,
    Authenticated {
        connection_id: String,
        next_sequence: u64,
        requests_issued: u16,
        health_pending: bool,
    },
    Closed,
}

/// Stateful client for the closed `agent-ipc.1` health protocol.
///
/// The client cannot emit an authentication message until it has verified the
/// server's domain-separated proof. It permits only one health request in
/// flight and closes itself after any invalid transition or response.
pub struct AgentIpcClient {
    adapter_id: String,
    adapter_version: String,
    authentication_secret: [u8; AUTH_VALUE_BYTES],
    state: AgentIpcClientState,
}

impl AgentIpcClient {
    pub fn new(
        adapter_id: impl Into<String>,
        adapter_version: impl Into<String>,
        mut authentication_secret: [u8; AUTH_VALUE_BYTES],
    ) -> Result<Self, IpcError> {
        let adapter_id = adapter_id.into();
        let adapter_version = adapter_version.into();
        if validate_adapter_identity(&adapter_id, &adapter_version).is_err() {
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
            authentication_secret,
            state: AgentIpcClientState::Ready,
        })
    }

    pub fn phase(&self) -> AgentIpcClientPhase {
        match self.state {
            AgentIpcClientState::Ready => AgentIpcClientPhase::Ready,
            AgentIpcClientState::AwaitingChallenge { .. } => AgentIpcClientPhase::AwaitingChallenge,
            AgentIpcClientState::AwaitingAuthentication => {
                AgentIpcClientPhase::AwaitingAuthentication
            }
            AgentIpcClientState::Authenticated {
                health_pending: false,
                ..
            } => AgentIpcClientPhase::Authenticated,
            AgentIpcClientState::Authenticated {
                health_pending: true,
                ..
            } => AgentIpcClientPhase::AwaitingHealth,
            AgentIpcClientState::Closed => AgentIpcClientPhase::Closed,
        }
    }

    pub fn begin_handshake(&mut self) -> Result<ClientMessage, IpcError> {
        if !matches!(self.state, AgentIpcClientState::Ready) {
            return self.close_with(IpcError::InvalidClientState);
        }
        let client_nonce = random_authentication_value()?;
        self.state = AgentIpcClientState::AwaitingChallenge {
            client_nonce: client_nonce.clone(),
        };
        Ok(ClientMessage::Hello {
            protocol_version: AGENT_IPC_PROTOCOL_VERSION.to_owned(),
            adapter_id: self.adapter_id.clone(),
            adapter_version: self.adapter_version.clone(),
            client_nonce,
        })
    }

    /// Verifies the server proof before constructing the client proof.
    pub fn accept_challenge(&mut self, response: ServerMessage) -> Result<ClientMessage, IpcError> {
        let previous = std::mem::replace(&mut self.state, AgentIpcClientState::Closed);
        let AgentIpcClientState::AwaitingChallenge { client_nonce } = previous else {
            return Err(IpcError::InvalidClientState);
        };
        let ServerMessage::Challenge {
            protocol_version,
            challenge_id,
            challenge,
            server_proof,
            expires_in_ms,
        } = response
        else {
            return match response {
                ServerMessage::Error { code } => Err(IpcError::ServerRejected(code)),
                _ => Err(IpcError::InvalidServerMessage),
            };
        };
        if protocol_version != AGENT_IPC_PROTOCOL_VERSION || expires_in_ms != CHALLENGE_TTL_MS {
            return Err(IpcError::UnsupportedContract);
        }
        let binding = AuthenticationBinding {
            challenge_id: &challenge_id,
            challenge: &challenge,
            client_nonce: &client_nonce,
            adapter_id: &self.adapter_id,
            adapter_version: &self.adapter_version,
        };
        verify_server_authentication_proof(&self.authentication_secret, &binding, &server_proof)
            .map_err(|_| IpcError::ServerAuthenticationFailed)?;
        let proof = create_authentication_proof(&self.authentication_secret, &binding)?;
        self.state = AgentIpcClientState::AwaitingAuthentication;
        Ok(ClientMessage::Authenticate {
            protocol_version: AGENT_IPC_PROTOCOL_VERSION.to_owned(),
            challenge_id,
            proof,
        })
    }

    pub fn accept_authenticated(&mut self, response: ServerMessage) -> Result<(), IpcError> {
        let previous = std::mem::replace(&mut self.state, AgentIpcClientState::Closed);
        if !matches!(previous, AgentIpcClientState::AwaitingAuthentication) {
            return Err(IpcError::InvalidClientState);
        }
        let ServerMessage::Authenticated {
            protocol_version,
            connection_id,
            max_frame_bytes,
            max_requests_per_connection,
            next_sequence,
        } = response
        else {
            return match response {
                ServerMessage::Error { code } => Err(IpcError::ServerRejected(code)),
                _ => Err(IpcError::InvalidServerMessage),
            };
        };
        if protocol_version != AGENT_IPC_PROTOCOL_VERSION
            || max_frame_bytes != MAX_FRAME_BYTES
            || max_requests_per_connection != MAX_REQUESTS_PER_CONNECTION
            || next_sequence != 1
            || validate_authentication_value(&connection_id).is_err()
        {
            return Err(IpcError::UnsupportedContract);
        }
        self.state = AgentIpcClientState::Authenticated {
            connection_id,
            next_sequence,
            requests_issued: 0,
            health_pending: false,
        };
        Ok(())
    }

    pub fn health_request(&mut self) -> Result<ClientMessage, IpcError> {
        let AgentIpcClientState::Authenticated {
            connection_id,
            next_sequence,
            requests_issued,
            health_pending,
        } = &mut self.state
        else {
            return self.close_with(IpcError::InvalidClientState);
        };
        if *health_pending {
            return self.close_with(IpcError::InvalidClientState);
        }
        if *requests_issued >= MAX_REQUESTS_PER_CONNECTION {
            return self.close_with(IpcError::RequestLimitReached);
        }
        let message = ClientMessage::Health {
            protocol_version: AGENT_IPC_PROTOCOL_VERSION.to_owned(),
            connection_id: connection_id.clone(),
            sequence: *next_sequence,
        };
        *requests_issued += 1;
        *health_pending = true;
        Ok(message)
    }

    pub fn accept_health(&mut self, response: ServerMessage) -> Result<(), IpcError> {
        let previous = std::mem::replace(&mut self.state, AgentIpcClientState::Closed);
        let AgentIpcClientState::Authenticated {
            connection_id,
            next_sequence,
            requests_issued,
            health_pending: true,
        } = previous
        else {
            return Err(IpcError::InvalidClientState);
        };
        let ServerMessage::Health {
            encrypted_store,
            adapter_authentication,
            next_sequence: supplied_next_sequence,
        } = response
        else {
            return match response {
                ServerMessage::Error { code } => Err(IpcError::ServerRejected(code)),
                _ => Err(IpcError::InvalidServerMessage),
            };
        };
        let expected_next_sequence = next_sequence
            .checked_add(1)
            .ok_or(IpcError::InvalidServerMessage)?;
        if encrypted_store != ComponentStatus::Ready
            || adapter_authentication != ComponentStatus::Ready
            || supplied_next_sequence != expected_next_sequence
        {
            return Err(IpcError::InvalidServerMessage);
        }
        self.state = AgentIpcClientState::Authenticated {
            connection_id,
            next_sequence: supplied_next_sequence,
            requests_issued,
            health_pending: false,
        };
        Ok(())
    }

    fn close_with<T>(&mut self, error: IpcError) -> Result<T, IpcError> {
        self.state = AgentIpcClientState::Closed;
        Err(error)
    }
}

impl Drop for AgentIpcClient {
    fn drop(&mut self) {
        self.authentication_secret.zeroize();
    }
}

pub fn validate_authentication_value(value: &str) -> Result<(), IpcError> {
    if value.is_empty() || value.len() > MAX_AUTH_VALUE_BYTES {
        return Err(IpcError::InvalidAuthentication);
    }
    let decoded = URL_SAFE_NO_PAD
        .decode(value)
        .map_err(|_| IpcError::InvalidAuthentication)?;
    if decoded.len() != AUTH_VALUE_BYTES {
        return Err(IpcError::InvalidAuthentication);
    }
    Ok(())
}

pub fn random_authentication_value() -> Result<String, IpcError> {
    let mut value = [0_u8; AUTH_VALUE_BYTES];
    getrandom::fill(&mut value).map_err(|_| IpcError::RandomnessUnavailable)?;
    Ok(URL_SAFE_NO_PAD.encode(value))
}

fn validate_binding(binding: &AuthenticationBinding<'_>) -> Result<(), IpcError> {
    validate_authentication_value(binding.challenge_id)?;
    validate_authentication_value(binding.challenge)?;
    validate_authentication_value(binding.client_nonce)?;
    for value in [binding.adapter_id, binding.adapter_version] {
        if value.is_empty() || value.len() > MAX_AUTH_VALUE_BYTES {
            return Err(IpcError::InvalidAuthentication);
        }
    }
    Ok(())
}

fn create_role_proof(
    secret: &[u8; AUTH_VALUE_BYTES],
    domain: &[u8],
    binding: &AuthenticationBinding<'_>,
) -> Result<String, IpcError> {
    validate_binding(binding)?;
    let mut mac =
        HmacSha256::new_from_slice(secret).map_err(|_| IpcError::InvalidAuthentication)?;
    update_mac(&mut mac, domain, binding);
    Ok(URL_SAFE_NO_PAD.encode(mac.finalize().into_bytes()))
}

fn verify_role_proof(
    secret: &[u8; AUTH_VALUE_BYTES],
    domain: &[u8],
    binding: &AuthenticationBinding<'_>,
    encoded_proof: &str,
) -> Result<(), IpcError> {
    validate_binding(binding)?;
    if encoded_proof.is_empty() || encoded_proof.len() > MAX_AUTH_VALUE_BYTES {
        return Err(IpcError::InvalidAuthentication);
    }
    let proof = URL_SAFE_NO_PAD
        .decode(encoded_proof)
        .map_err(|_| IpcError::InvalidAuthentication)?;
    let mut mac =
        HmacSha256::new_from_slice(secret).map_err(|_| IpcError::InvalidAuthentication)?;
    update_mac(&mut mac, domain, binding);
    mac.verify_slice(&proof)
        .map_err(|_| IpcError::InvalidAuthentication)
}

fn update_mac(mac: &mut HmacSha256, domain: &[u8], binding: &AuthenticationBinding<'_>) {
    for value in [
        domain,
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

pub fn read_client_message(reader: &mut impl Read) -> Result<Option<ClientMessage>, IpcError> {
    let Some(body) = read_frame(reader)? else {
        return Ok(None);
    };
    serde_json::from_slice(&body)
        .map(Some)
        .map_err(|_| IpcError::InvalidFrame)
}

pub fn write_client_message(
    writer: &mut impl Write,
    message: &ClientMessage,
) -> Result<(), IpcError> {
    let body = serde_json::to_vec(message).map_err(|_| IpcError::InvalidFrame)?;
    write_frame(writer, &body)
}

pub fn read_server_message(reader: &mut impl Read) -> Result<Option<ServerMessage>, IpcError> {
    let Some(body) = read_frame(reader)? else {
        return Ok(None);
    };
    serde_json::from_slice(&body)
        .map(Some)
        .map_err(|_| IpcError::InvalidFrame)
}

pub fn write_server_message(
    writer: &mut impl Write,
    response: &ServerMessage,
) -> Result<(), IpcError> {
    let body = serde_json::to_vec(response).map_err(|_| IpcError::InvalidFrame)?;
    write_frame(writer, &body)
}

pub fn read_frame(reader: &mut impl Read) -> Result<Option<Vec<u8>>, IpcError> {
    let mut length_bytes = [0_u8; 4];
    let first = reader
        .read(&mut length_bytes[..1])
        .map_err(|_| IpcError::InvalidFrame)?;
    if first == 0 {
        return Ok(None);
    }
    reader
        .read_exact(&mut length_bytes[1..])
        .map_err(|_| IpcError::InvalidFrame)?;
    let length = u32::from_be_bytes(length_bytes) as usize;
    if length == 0 {
        return Err(IpcError::InvalidFrame);
    }
    if length > MAX_FRAME_BYTES {
        return Err(IpcError::PayloadTooLarge);
    }
    let mut body = vec![0_u8; length];
    reader
        .read_exact(&mut body)
        .map_err(|_| IpcError::InvalidFrame)?;
    Ok(Some(body))
}

pub fn write_frame(writer: &mut impl Write, body: &[u8]) -> Result<(), IpcError> {
    if body.is_empty() {
        return Err(IpcError::InvalidFrame);
    }
    if body.len() > MAX_FRAME_BYTES {
        return Err(IpcError::PayloadTooLarge);
    }
    let length = u32::try_from(body.len()).map_err(|_| IpcError::PayloadTooLarge)?;
    writer
        .write_all(&length.to_be_bytes())
        .and_then(|_| writer.write_all(body))
        .and_then(|_| writer.flush())
        .map_err(|_| IpcError::InvalidFrame)
}

#[derive(Debug, Error, PartialEq, Eq)]
pub enum IpcError {
    #[error("IPC frame is invalid")]
    InvalidFrame,
    #[error("IPC frame exceeds the maximum size")]
    PayloadTooLarge,
    #[error("IPC authentication material is invalid")]
    InvalidAuthentication,
    #[error("IPC adapter identity is invalid")]
    InvalidAdapterIdentity,
    #[error("agent IPC client transition is invalid")]
    InvalidClientState,
    #[error("agent IPC server message is invalid")]
    InvalidServerMessage,
    #[error("agent IPC server authentication failed")]
    ServerAuthenticationFailed,
    #[error("agent IPC server contract is unsupported")]
    UnsupportedContract,
    #[error("agent IPC server rejected the request")]
    ServerRejected(ErrorCode),
    #[error("agent IPC v2 server rejected the request")]
    ServerRejectedV2(ErrorCodeV2),
    #[error("agent IPC role does not permit this capability")]
    CapabilityDenied,
    #[error("agent IPC connection request limit reached")]
    RequestLimitReached,
    #[error("operating-system randomness is unavailable")]
    RandomnessUnavailable,
}

#[cfg(test)]
mod tests {
    use std::io::Cursor;

    use super::*;

    fn auth_value(byte: u8) -> String {
        URL_SAFE_NO_PAD.encode([byte; AUTH_VALUE_BYTES])
    }

    fn client_awaiting_authentication(secret: [u8; AUTH_VALUE_BYTES]) -> AgentIpcClient {
        let mut client = AgentIpcClient::new("dev.measurably.codex-hook", "1.0.0", secret).unwrap();
        let ClientMessage::Hello { client_nonce, .. } = client.begin_handshake().unwrap() else {
            panic!("expected hello")
        };
        let challenge_id = auth_value(1);
        let challenge = auth_value(2);
        let server_proof = create_server_authentication_proof(
            &secret,
            &AuthenticationBinding {
                challenge_id: &challenge_id,
                challenge: &challenge,
                client_nonce: &client_nonce,
                adapter_id: "dev.measurably.codex-hook",
                adapter_version: "1.0.0",
            },
        )
        .unwrap();
        assert!(matches!(
            client
                .accept_challenge(ServerMessage::Challenge {
                    protocol_version: AGENT_IPC_PROTOCOL_VERSION.to_owned(),
                    challenge_id,
                    challenge,
                    server_proof,
                    expires_in_ms: CHALLENGE_TTL_MS,
                })
                .unwrap(),
            ClientMessage::Authenticate { .. }
        ));
        client
    }

    fn authenticated_client(secret: [u8; AUTH_VALUE_BYTES]) -> AgentIpcClient {
        let mut client = client_awaiting_authentication(secret);
        client
            .accept_authenticated(ServerMessage::Authenticated {
                protocol_version: AGENT_IPC_PROTOCOL_VERSION.to_owned(),
                connection_id: auth_value(4),
                max_frame_bytes: MAX_FRAME_BYTES,
                max_requests_per_connection: MAX_REQUESTS_PER_CONNECTION,
                next_sequence: 1,
            })
            .unwrap();
        client
    }

    #[test]
    fn framing_is_big_endian_bounded_and_rejects_truncation() {
        let mut encoded = Vec::new();
        write_frame(&mut encoded, br#"{"type":"health"}"#).unwrap();
        assert_eq!(&encoded[..4], &[0, 0, 0, 17]);
        assert_eq!(
            read_frame(&mut Cursor::new(encoded)).unwrap().unwrap(),
            br#"{"type":"health"}"#
        );

        let mut oversized = Cursor::new(((MAX_FRAME_BYTES as u32) + 1).to_be_bytes());
        assert_eq!(read_frame(&mut oversized), Err(IpcError::PayloadTooLarge));
        assert_eq!(
            read_frame(&mut Cursor::new([0, 0, 0, 2, b'{'])),
            Err(IpcError::InvalidFrame)
        );
    }

    #[test]
    fn authentication_proof_is_bound_and_constant_time_verified() {
        let secret = [7_u8; AUTH_VALUE_BYTES];
        let challenge_id = auth_value(1);
        let challenge = auth_value(2);
        let nonce = auth_value(3);
        let binding = AuthenticationBinding {
            challenge_id: &challenge_id,
            challenge: &challenge,
            client_nonce: &nonce,
            adapter_id: "dev.measurably.codex-hook",
            adapter_version: "1.0.0",
        };
        let proof = create_authentication_proof(&secret, &binding).unwrap();
        assert_eq!(proof, "-JR70dyh1mmNakIHLSXZhIks_yrxTDoYFX4pGM4Uqdg");
        verify_authentication_proof(&secret, &binding, &proof).unwrap();
        let server_proof = create_server_authentication_proof(&secret, &binding).unwrap();
        assert_eq!(server_proof, "rYIRsxxB3g4XRZ8IQ4qe6xevgnz6w8nyjAhbOhT_ejA");
        assert_ne!(server_proof, proof);
        verify_server_authentication_proof(&secret, &binding, &server_proof).unwrap();
        assert_eq!(
            verify_authentication_proof(&[8_u8; AUTH_VALUE_BYTES], &binding, &proof),
            Err(IpcError::InvalidAuthentication)
        );
    }

    #[test]
    fn unknown_message_fields_are_rejected() {
        let body = br#"{"type":"hello","protocol_version":"agent-ipc.1","adapter_id":"dev.measurably.test","adapter_version":"1.0.0","client_nonce":"AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA","prompt":"must not exist"}"#;
        let mut frame = Vec::new();
        write_frame(&mut frame, body).unwrap();
        assert!(matches!(
            read_client_message(&mut Cursor::new(frame)),
            Err(IpcError::InvalidFrame)
        ));
    }

    #[test]
    fn client_verifies_server_before_emitting_authentication() {
        let secret = [7_u8; AUTH_VALUE_BYTES];
        let mut client = AgentIpcClient::new("dev.measurably.codex-hook", "1.0.0", secret).unwrap();
        assert_eq!(client.phase(), AgentIpcClientPhase::Ready);
        let ClientMessage::Hello {
            protocol_version,
            adapter_id,
            adapter_version,
            client_nonce,
        } = client.begin_handshake().unwrap()
        else {
            panic!("expected hello")
        };
        assert_eq!(protocol_version, AGENT_IPC_PROTOCOL_VERSION);
        assert_eq!(adapter_id, "dev.measurably.codex-hook");
        assert_eq!(adapter_version, "1.0.0");
        assert_eq!(client.phase(), AgentIpcClientPhase::AwaitingChallenge);

        let challenge_id = auth_value(1);
        let challenge = auth_value(2);
        let binding = AuthenticationBinding {
            challenge_id: &challenge_id,
            challenge: &challenge,
            client_nonce: &client_nonce,
            adapter_id: &adapter_id,
            adapter_version: &adapter_version,
        };
        let server_proof = create_server_authentication_proof(&secret, &binding).unwrap();
        let ClientMessage::Authenticate {
            protocol_version,
            challenge_id: returned_challenge_id,
            proof,
        } = client
            .accept_challenge(ServerMessage::Challenge {
                protocol_version: AGENT_IPC_PROTOCOL_VERSION.to_owned(),
                challenge_id: challenge_id.clone(),
                challenge: challenge.clone(),
                server_proof,
                expires_in_ms: CHALLENGE_TTL_MS,
            })
            .unwrap()
        else {
            panic!("expected authenticate")
        };
        assert_eq!(protocol_version, AGENT_IPC_PROTOCOL_VERSION);
        assert_eq!(returned_challenge_id, challenge_id);
        verify_authentication_proof(&secret, &binding, &proof).unwrap();
        assert_eq!(client.phase(), AgentIpcClientPhase::AwaitingAuthentication);
    }

    #[test]
    fn invalid_server_proof_is_terminal_and_never_emits_authentication() {
        let secret = [7_u8; AUTH_VALUE_BYTES];
        let mut client = AgentIpcClient::new("dev.measurably.codex-hook", "1.0.0", secret).unwrap();
        let ClientMessage::Hello { client_nonce, .. } = client.begin_handshake().unwrap() else {
            panic!("expected hello")
        };
        let error = match client.accept_challenge(ServerMessage::Challenge {
            protocol_version: AGENT_IPC_PROTOCOL_VERSION.to_owned(),
            challenge_id: auth_value(1),
            challenge: auth_value(2),
            server_proof: auth_value(9),
            expires_in_ms: CHALLENGE_TTL_MS,
        }) {
            Ok(_) => panic!("unverified server must not produce authentication"),
            Err(error) => error,
        };
        assert_eq!(error, IpcError::ServerAuthenticationFailed);
        assert_eq!(client.phase(), AgentIpcClientPhase::Closed);
        assert!(matches!(
            client.accept_challenge(ServerMessage::Error {
                code: ErrorCode::HandshakeFailed
            }),
            Err(IpcError::InvalidClientState)
        ));
        assert_eq!(validate_authentication_value(&client_nonce), Ok(()));
    }

    #[test]
    fn client_rejects_a_changed_challenge_ttl_even_with_a_valid_server_proof() {
        let secret = [7_u8; AUTH_VALUE_BYTES];
        let mut client = AgentIpcClient::new("dev.measurably.codex-hook", "1.0.0", secret).unwrap();
        let ClientMessage::Hello { client_nonce, .. } = client.begin_handshake().unwrap() else {
            panic!("expected hello")
        };
        let challenge_id = auth_value(1);
        let challenge = auth_value(2);
        let server_proof = create_server_authentication_proof(
            &secret,
            &AuthenticationBinding {
                challenge_id: &challenge_id,
                challenge: &challenge,
                client_nonce: &client_nonce,
                adapter_id: "dev.measurably.codex-hook",
                adapter_version: "1.0.0",
            },
        )
        .unwrap();

        assert!(matches!(
            client.accept_challenge(ServerMessage::Challenge {
                protocol_version: AGENT_IPC_PROTOCOL_VERSION.to_owned(),
                challenge_id,
                challenge,
                server_proof,
                expires_in_ms: CHALLENGE_TTL_MS + 1,
            }),
            Err(IpcError::UnsupportedContract)
        ));
        assert_eq!(client.phase(), AgentIpcClientPhase::Closed);
    }

    #[test]
    fn client_enforces_negotiated_contract_sequence_and_request_cap() {
        let secret = [7_u8; AUTH_VALUE_BYTES];
        let mut client = authenticated_client(secret);
        assert_eq!(client.phase(), AgentIpcClientPhase::Authenticated);

        for sequence in 1..=u64::from(MAX_REQUESTS_PER_CONNECTION) {
            let ClientMessage::Health {
                protocol_version,
                connection_id,
                sequence: supplied_sequence,
            } = client.health_request().unwrap()
            else {
                panic!("expected health")
            };
            assert_eq!(protocol_version, AGENT_IPC_PROTOCOL_VERSION);
            assert_eq!(connection_id, auth_value(4));
            assert_eq!(supplied_sequence, sequence);
            assert_eq!(client.phase(), AgentIpcClientPhase::AwaitingHealth);
            client
                .accept_health(ServerMessage::Health {
                    encrypted_store: ComponentStatus::Ready,
                    adapter_authentication: ComponentStatus::Ready,
                    next_sequence: sequence + 1,
                })
                .unwrap();
        }

        assert!(matches!(
            client.health_request(),
            Err(IpcError::RequestLimitReached)
        ));
        assert_eq!(client.phase(), AgentIpcClientPhase::Closed);
    }

    #[test]
    fn client_rejects_out_of_order_and_mismatched_server_transitions() {
        let secret = [7_u8; AUTH_VALUE_BYTES];
        let mut client = client_awaiting_authentication(secret);
        assert_eq!(
            client.accept_authenticated(ServerMessage::Authenticated {
                protocol_version: AGENT_IPC_PROTOCOL_VERSION.to_owned(),
                connection_id: auth_value(4),
                max_frame_bytes: MAX_FRAME_BYTES,
                max_requests_per_connection: MAX_REQUESTS_PER_CONNECTION - 1,
                next_sequence: 1,
            }),
            Err(IpcError::UnsupportedContract)
        );
        assert_eq!(client.phase(), AgentIpcClientPhase::Closed);

        let mut client = authenticated_client(secret);
        client.health_request().unwrap();
        assert_eq!(
            client.accept_health(ServerMessage::Health {
                encrypted_store: ComponentStatus::Ready,
                adapter_authentication: ComponentStatus::Ready,
                next_sequence: 9,
            }),
            Err(IpcError::InvalidServerMessage)
        );
        assert_eq!(client.phase(), AgentIpcClientPhase::Closed);

        let mut client = AgentIpcClient::new("dev.measurably.codex-hook", "1.0.0", secret).unwrap();
        assert!(matches!(
            client.health_request(),
            Err(IpcError::InvalidClientState)
        ));
        assert_eq!(client.phase(), AgentIpcClientPhase::Closed);
    }

    #[test]
    fn client_identity_secret_and_errors_are_content_free_and_bounded() {
        assert!(matches!(
            AgentIpcClient::new("bad id", "1.0.0", [7_u8; AUTH_VALUE_BYTES]),
            Err(IpcError::InvalidAdapterIdentity)
        ));
        assert!(matches!(
            AgentIpcClient::new(
                "dev.measurably.codex-hook",
                "1.0.0",
                [0_u8; AUTH_VALUE_BYTES]
            ),
            Err(IpcError::InvalidAuthentication)
        ));

        const CONTENT_CANARY: &str = "private.prompt.canary.must-not-appear";
        let body =
            format!(r#"{{"type":"error","code":"handshake_failed","message":"{CONTENT_CANARY}"}}"#);
        let mut frame = Vec::new();
        write_frame(&mut frame, body.as_bytes()).unwrap();
        assert_eq!(
            read_server_message(&mut Cursor::new(frame)),
            Err(IpcError::InvalidFrame)
        );

        let error = IpcError::ServerRejected(ErrorCode::HandshakeFailed);
        assert!(!error.to_string().contains(CONTENT_CANARY));
        assert_eq!(error.to_string(), "agent IPC server rejected the request");
    }
}
