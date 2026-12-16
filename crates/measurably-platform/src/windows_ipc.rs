//! Current-logon-scoped Windows named-pipe transport.
//!
//! The pipe name is selected by the platform layer, never by a caller. Access
//! is restricted to the current logon SID, network identities are explicitly
//! denied, remote clients are rejected by the kernel, and both endpoints
//! re-check the connected process logon SID before protocol parsing.

use std::{
    ffi::c_void,
    io::{self, Read, Write},
    os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle},
    ptr::{null, null_mut},
    sync::{
        Arc, Condvar, Mutex,
        atomic::{AtomicBool, Ordering},
    },
};

use hmac::{Hmac, Mac};
use sha2::Sha256;
use thiserror::Error;
use windows_sys::Win32::{
    Foundation::{
        ERROR_ACCESS_DENIED, ERROR_ALREADY_EXISTS, ERROR_BROKEN_PIPE, ERROR_INSUFFICIENT_BUFFER,
        ERROR_IO_PENDING, ERROR_NO_DATA, ERROR_OPERATION_ABORTED, ERROR_PIPE_BUSY,
        ERROR_PIPE_CONNECTED, ERROR_PIPE_NOT_CONNECTED, FALSE, GetLastError, INVALID_HANDLE_VALUE,
        LocalFree, TRUE, WAIT_OBJECT_0, WAIT_TIMEOUT,
    },
    Security::{
        Authorization::{
            ConvertSidToStringSidW, ConvertStringSecurityDescriptorToSecurityDescriptorW,
            SDDL_REVISION_1,
        },
        CopySid, EqualSid, GetLengthSid, GetTokenInformation, IsValidSid, PSID,
        SECURITY_ATTRIBUTES, SID_AND_ATTRIBUTES, TOKEN_GROUPS, TOKEN_QUERY, TokenGroups,
    },
    Storage::FileSystem::{
        CreateFileW, FILE_APPEND_DATA, FILE_FLAG_FIRST_PIPE_INSTANCE, FILE_FLAG_OVERLAPPED,
        FILE_READ_DATA, FILE_WRITE_DATA, OPEN_EXISTING, PIPE_ACCESS_DUPLEX, ReadFile,
        SECURITY_IDENTIFICATION, SECURITY_SQOS_PRESENT, SYNCHRONIZE, WriteFile,
    },
    System::{
        IO::{CancelIoEx, GetOverlappedResult, OVERLAPPED},
        Pipes::{
            ConnectNamedPipe, CreateNamedPipeW, DisconnectNamedPipe, GetNamedPipeClientProcessId,
            GetNamedPipeClientSessionId, GetNamedPipeServerProcessId, GetNamedPipeServerSessionId,
            PIPE_READMODE_BYTE, PIPE_REJECT_REMOTE_CLIENTS, PIPE_TYPE_BYTE, PIPE_WAIT,
            WaitNamedPipeW,
        },
        SystemServices::SE_GROUP_LOGON_ID,
        Threading::{
            CreateEventW, GetCurrentProcess, GetCurrentProcessId, INFINITE, OpenProcess,
            OpenProcessToken, PROCESS_QUERY_LIMITED_INFORMATION, SetEvent, WaitForSingleObject,
        },
    },
};

pub const NAMED_PIPE_PREFIX: &str = r"\\.\pipe\measurably-agent-v2-";
pub const MAX_PIPE_MESSAGE_BYTES: usize = 64 * 1024;
pub const ENDPOINT_CAPABILITY_BYTES: usize = 32;
const CONNECTION_IO_TIMEOUT_MS: u32 = 5_000;
const SERVER_MAX_INSTANCES: u32 = 1;
const SERVICE_LEASE_PREFIX: &str = r"Local\MeasurablyAgentLeaseV2-";
const CREDENTIAL_PROVISIONING_LEASE_NAME: &str = r"Local\MeasurablyCredentialProvisioningLeaseV2";
const ENDPOINT_NAME_CONTEXT: &[u8] = b"dev.measurably.windows-ipc.endpoint-name.v2";
const SERVICE_LEASE_CONTEXT: &[u8] = b"dev.measurably.windows-ipc.service-lease.v2";
const CLIENT_DATA_ACCESS: u32 = FILE_READ_DATA | FILE_WRITE_DATA | SYNCHRONIZE;
const CLIENT_OPEN_FLAGS: u32 =
    FILE_FLAG_OVERLAPPED | SECURITY_SQOS_PRESENT | SECURITY_IDENTIFICATION;
const CLIENT_DACL_ACCESS: u32 = 0x0012_0003;
const _: () = assert!(CLIENT_DACL_ACCESS & FILE_APPEND_DATA == 0);

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct WindowsNamedPipeRequirements {
    pub capability_bound_endpoint: bool,
    pub current_logon_sid_dacl: bool,
    pub deny_network: bool,
    pub reject_cross_session_peers: bool,
    pub single_server_instance: bool,
    pub client_impersonation_disabled: bool,
    pub message_size_limit: usize,
}

pub const fn named_pipe_requirements() -> WindowsNamedPipeRequirements {
    WindowsNamedPipeRequirements {
        capability_bound_endpoint: true,
        current_logon_sid_dacl: true,
        deny_network: true,
        reject_cross_session_peers: true,
        single_server_instance: true,
        client_impersonation_disabled: true,
        message_size_limit: MAX_PIPE_MESSAGE_BYTES,
    }
}

#[derive(Debug, Error, Clone, Copy, PartialEq, Eq)]
pub enum LocalIpcError {
    #[error("the user-private runtime directory is unavailable")]
    RuntimeDirectoryUnavailable,
    #[error("the runtime path is not an absolute directory owned only by the current user")]
    InsecureRuntimeDirectory,
    #[error("another per-user agent already owns the service lease")]
    AlreadyRunning,
    #[error("the local IPC endpoint is unavailable")]
    EndpointUnavailable,
    #[error("the local IPC peer is not the current user logon")]
    PeerIdentityMismatch,
}

/// A server endpoint whose kernel ACL and peer checks are tied to this logon.
pub struct UserScopedNamedPipeListener {
    logon_sid: SidBuffer,
    state: Arc<ListenerState>,
    nonblocking: AtomicBool,
    _service_lease: PrivateServiceLease,
}

struct ListenerState {
    slot: Mutex<ListenerSlot>,
    available: Condvar,
}

struct ListenerSlot {
    pending: Option<PendingPipe>,
    failed: bool,
}

impl UserScopedNamedPipeListener {
    pub fn bind_default(
        endpoint_capability: &[u8; ENDPOINT_CAPABILITY_BYTES],
        service_lease_secret: &[u8; ENDPOINT_CAPABILITY_BYTES],
    ) -> Result<Self, LocalIpcError> {
        let logon_sid = current_logon_sid()?;
        let lease_name = service_lease_name(service_lease_secret);
        let service_lease = PrivateServiceLease::acquire(&lease_name)?;
        let pipe_name = endpoint_pipe_name(endpoint_capability);
        let pending = PendingPipe::create(&pipe_name, &logon_sid)?;
        Ok(Self {
            logon_sid,
            state: Arc::new(ListenerState {
                slot: Mutex::new(ListenerSlot {
                    pending: Some(pending),
                    failed: false,
                }),
                available: Condvar::new(),
            }),
            nonblocking: AtomicBool::new(false),
            _service_lease: service_lease,
        })
    }

    pub fn set_nonblocking(&self, nonblocking: bool) -> Result<(), LocalIpcError> {
        self.nonblocking.store(nonblocking, Ordering::Release);
        Ok(())
    }

    pub fn accept(&self) -> Result<VerifiedNamedPipeStream, LocalIpcError> {
        loop {
            if let Some(stream) = self.accept_with_timeout(INFINITE)? {
                return Ok(stream);
            }
        }
    }

    pub fn try_accept(&self) -> Result<Option<VerifiedNamedPipeStream>, LocalIpcError> {
        let wait = if self.nonblocking.load(Ordering::Acquire) {
            0
        } else {
            INFINITE
        };
        self.accept_with_timeout(wait)
    }

    fn accept_with_timeout(
        &self,
        wait_ms: u32,
    ) -> Result<Option<VerifiedNamedPipeStream>, LocalIpcError> {
        self.accept_with_verifier(wait_ms, |handle| {
            verify_server_peer(handle, &self.logon_sid)
        })
    }

    fn accept_with_verifier(
        &self,
        wait_ms: u32,
        verify: impl FnOnce(windows_sys::Win32::Foundation::HANDLE) -> Result<(), LocalIpcError>,
    ) -> Result<Option<VerifiedNamedPipeStream>, LocalIpcError> {
        let mut slot = self
            .state
            .slot
            .lock()
            .map_err(|_| LocalIpcError::EndpointUnavailable)?;
        while slot.pending.is_none() {
            if slot.failed {
                return Err(LocalIpcError::EndpointUnavailable);
            }
            if wait_ms == 0 {
                return Ok(None);
            }
            slot = self
                .state
                .available
                .wait(slot)
                .map_err(|_| LocalIpcError::EndpointUnavailable)?;
        }
        let pending = slot
            .pending
            .as_mut()
            .ok_or(LocalIpcError::EndpointUnavailable)?;
        if !pending.wait_until_connected(wait_ms)? {
            return Ok(None);
        }
        let mut connected = slot
            .pending
            .take()
            .ok_or(LocalIpcError::EndpointUnavailable)?;
        let handle = connected
            .handle
            .take()
            .ok_or(LocalIpcError::EndpointUnavailable)?;
        connected.connect_pending = false;
        drop(slot);

        let mut stream = VerifiedNamedPipeStream {
            handle: Some(handle),
            recycle: Some(Arc::clone(&self.state)),
        };
        if verify(stream.raw_handle()).is_err() {
            // Rejection is connection-scoped: recycle the sole first-instance
            // handle before returning to the accept loop.
            stream.recycle_server_handle()?;
            return Ok(None);
        }
        Ok(Some(stream))
    }
}

/// A byte-stream handle returned only after the remote process logon SID and
/// Windows session ID have both matched the current process.
pub struct VerifiedNamedPipeStream {
    handle: Option<OwnedHandle>,
    recycle: Option<Arc<ListenerState>>,
}

pub type UserScopedListener = UserScopedNamedPipeListener;
pub type VerifiedLocalStream = VerifiedNamedPipeStream;

impl Read for VerifiedNamedPipeStream {
    fn read(&mut self, buffer: &mut [u8]) -> io::Result<usize> {
        if buffer.is_empty() {
            return Ok(0);
        }
        let requested = buffer.len().min(u32::MAX as usize) as u32;
        overlapped_io(
            self.raw_handle(),
            |overlapped| unsafe {
                ReadFile(
                    self.raw_handle(),
                    buffer.as_mut_ptr(),
                    requested,
                    null_mut(),
                    overlapped,
                )
            },
            true,
        )
    }
}

impl Write for VerifiedNamedPipeStream {
    fn write(&mut self, buffer: &[u8]) -> io::Result<usize> {
        if buffer.is_empty() {
            return Ok(0);
        }
        let requested = buffer.len().min(u32::MAX as usize) as u32;
        overlapped_io(
            self.raw_handle(),
            |overlapped| unsafe {
                WriteFile(
                    self.raw_handle(),
                    buffer.as_ptr(),
                    requested,
                    null_mut(),
                    overlapped,
                )
            },
            false,
        )
    }

    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}

impl VerifiedNamedPipeStream {
    fn raw_handle(&self) -> windows_sys::Win32::Foundation::HANDLE {
        self.handle
            .as_ref()
            .expect("verified stream always owns a handle")
            .as_raw_handle()
    }

    fn recycle_server_handle(&mut self) -> Result<(), LocalIpcError> {
        let Some(state) = self.recycle.take() else {
            return Ok(());
        };
        let handle = self
            .handle
            .take()
            .ok_or(LocalIpcError::EndpointUnavailable)?;
        state.return_handle(handle)
    }
}

impl Drop for VerifiedNamedPipeStream {
    fn drop(&mut self) {
        let _ = self.recycle_server_handle();
    }
}

/// Connects only to the endpoint for the current Windows logon session and
/// verifies the owning server process before returning any readable bytes.
pub fn connect_default(
    endpoint_capability: &[u8; ENDPOINT_CAPABILITY_BYTES],
) -> Result<VerifiedNamedPipeStream, LocalIpcError> {
    let expected_sid = current_logon_sid()?;
    let pipe_name = endpoint_pipe_name(endpoint_capability);
    let handle = open_pipe(&pipe_name)?;
    verify_client_peer(handle.as_raw_handle(), &expected_sid)?;
    Ok(VerifiedNamedPipeStream {
        handle: Some(handle),
        recycle: None,
    })
}

struct PrivateServiceLease {
    _handle: OwnedHandle,
}

/// Current-logon-scoped guard for the explicit operation that creates the
/// endpoint-discovery and singleton-service capabilities. Keeping this guard
/// alive serializes cooperating provisioners without exporting either secret.
pub struct CredentialProvisioningLease {
    _handle: OwnedHandle,
}

impl CredentialProvisioningLease {
    pub fn acquire() -> Result<Self, LocalIpcError> {
        let logon_sid = current_logon_sid()?;
        let descriptor = SecurityDescriptor::for_logon_sid(&logon_sid)?;
        let attributes = SECURITY_ATTRIBUTES {
            nLength: std::mem::size_of::<SECURITY_ATTRIBUTES>() as u32,
            lpSecurityDescriptor: descriptor.0,
            bInheritHandle: FALSE,
        };
        let name = wide_null(CREDENTIAL_PROVISIONING_LEASE_NAME);
        let raw = unsafe { CreateEventW(&attributes, TRUE, FALSE, name.as_ptr()) };
        if raw.is_null() {
            return Err(LocalIpcError::EndpointUnavailable);
        }
        let handle = unsafe { OwnedHandle::from_raw_handle(raw) };
        if unsafe { GetLastError() } == ERROR_ALREADY_EXISTS {
            return Err(LocalIpcError::AlreadyRunning);
        }
        Ok(Self { _handle: handle })
    }
}

impl PrivateServiceLease {
    fn acquire(name: &[u16]) -> Result<Self, LocalIpcError> {
        let descriptor = SecurityDescriptor::for_service_lease()?;
        let attributes = SECURITY_ATTRIBUTES {
            nLength: std::mem::size_of::<SECURITY_ATTRIBUTES>() as u32,
            lpSecurityDescriptor: descriptor.0,
            bInheritHandle: FALSE,
        };
        let raw = unsafe { CreateEventW(&attributes, TRUE, FALSE, name.as_ptr()) };
        if raw.is_null() {
            return if unsafe { GetLastError() } == ERROR_ACCESS_DENIED {
                // The lease has an empty DACL after creation. Access denied for
                // this unguessable name therefore means an existing owner is
                // holding the singleton lease.
                Err(LocalIpcError::AlreadyRunning)
            } else {
                Err(LocalIpcError::EndpointUnavailable)
            };
        }
        let handle = unsafe { OwnedHandle::from_raw_handle(raw) };
        if unsafe { GetLastError() } == ERROR_ALREADY_EXISTS {
            return Err(LocalIpcError::AlreadyRunning);
        }
        Ok(Self { _handle: handle })
    }
}

impl ListenerState {
    fn return_handle(&self, handle: OwnedHandle) -> Result<(), LocalIpcError> {
        let pending = PendingPipe::reconnect(handle);
        let mut slot = self
            .slot
            .lock()
            .map_err(|_| LocalIpcError::EndpointUnavailable)?;
        match pending {
            Ok(pending) => {
                slot.pending = Some(pending);
                self.available.notify_one();
                Ok(())
            }
            Err(error) => {
                slot.failed = true;
                self.available.notify_all();
                Err(error)
            }
        }
    }
}

struct PendingPipe {
    handle: Option<OwnedHandle>,
    event: OwnedHandle,
    overlapped: Box<OVERLAPPED>,
    connect_pending: bool,
    connected: bool,
}

// SAFETY: the `OVERLAPPED` allocation is heap-pinned for the operation's full
// lifetime, contains no borrowed Rust pointers, and is cancelled/drained before
// drop. Windows permits waiting for and cancelling overlapped I/O from another
// thread through the owned handle.
unsafe impl Send for PendingPipe {}

impl PendingPipe {
    fn create(pipe_name: &[u16], logon_sid: &SidBuffer) -> Result<Self, LocalIpcError> {
        let descriptor = SecurityDescriptor::for_logon_sid(logon_sid)?;
        let attributes = SECURITY_ATTRIBUTES {
            nLength: std::mem::size_of::<SECURITY_ATTRIBUTES>() as u32,
            lpSecurityDescriptor: descriptor.0,
            bInheritHandle: FALSE,
        };
        let raw = unsafe {
            CreateNamedPipeW(
                pipe_name.as_ptr(),
                PIPE_ACCESS_DUPLEX | FILE_FLAG_OVERLAPPED | FILE_FLAG_FIRST_PIPE_INSTANCE,
                PIPE_TYPE_BYTE | PIPE_READMODE_BYTE | PIPE_WAIT | PIPE_REJECT_REMOTE_CLIENTS,
                SERVER_MAX_INSTANCES,
                MAX_PIPE_MESSAGE_BYTES as u32,
                MAX_PIPE_MESSAGE_BYTES as u32,
                CONNECTION_IO_TIMEOUT_MS,
                &attributes,
            )
        };
        if raw == INVALID_HANDLE_VALUE {
            let code = unsafe { GetLastError() };
            return if code == ERROR_ACCESS_DENIED {
                Err(LocalIpcError::AlreadyRunning)
            } else {
                Err(LocalIpcError::EndpointUnavailable)
            };
        }
        let handle = unsafe { OwnedHandle::from_raw_handle(raw) };
        Self::begin_connect(handle)
    }

    fn reconnect(handle: OwnedHandle) -> Result<Self, LocalIpcError> {
        if unsafe { DisconnectNamedPipe(handle.as_raw_handle()) } == FALSE
            && unsafe { GetLastError() } != ERROR_PIPE_NOT_CONNECTED
        {
            return Err(LocalIpcError::EndpointUnavailable);
        }
        Self::begin_connect(handle)
    }

    fn begin_connect(handle: OwnedHandle) -> Result<Self, LocalIpcError> {
        let event_raw = unsafe { CreateEventW(null(), FALSE, FALSE, null()) };
        if event_raw.is_null() {
            return Err(LocalIpcError::EndpointUnavailable);
        }
        let event = unsafe { OwnedHandle::from_raw_handle(event_raw) };
        let mut overlapped = Box::<OVERLAPPED>::default();
        overlapped.hEvent = event.as_raw_handle();
        let connected_now = unsafe { ConnectNamedPipe(handle.as_raw_handle(), &mut *overlapped) };
        let (connect_pending, connected) = if connected_now != FALSE {
            (false, true)
        } else {
            match unsafe { GetLastError() } {
                ERROR_IO_PENDING => (true, false),
                ERROR_PIPE_CONNECTED => {
                    if unsafe { SetEvent(event.as_raw_handle()) } == FALSE {
                        return Err(LocalIpcError::EndpointUnavailable);
                    }
                    (false, true)
                }
                _ => return Err(LocalIpcError::EndpointUnavailable),
            }
        };
        Ok(Self {
            handle: Some(handle),
            event,
            overlapped,
            connect_pending,
            connected,
        })
    }

    fn raw_handle(&self) -> windows_sys::Win32::Foundation::HANDLE {
        self.handle
            .as_ref()
            .expect("pending pipe always owns a handle")
            .as_raw_handle()
    }

    fn wait_until_connected(&mut self, wait_ms: u32) -> Result<bool, LocalIpcError> {
        if self.connected {
            return Ok(true);
        }
        if !self.connect_pending {
            return Err(LocalIpcError::EndpointUnavailable);
        }
        match unsafe { WaitForSingleObject(self.event.as_raw_handle(), wait_ms) } {
            WAIT_TIMEOUT => Ok(false),
            WAIT_OBJECT_0 => {
                let mut transferred = 0;
                if unsafe {
                    GetOverlappedResult(
                        self.raw_handle(),
                        &*self.overlapped,
                        &mut transferred,
                        FALSE,
                    )
                } == FALSE
                {
                    return Err(LocalIpcError::EndpointUnavailable);
                }
                self.connect_pending = false;
                self.connected = true;
                Ok(true)
            }
            _ => Err(LocalIpcError::EndpointUnavailable),
        }
    }
}

impl Drop for PendingPipe {
    fn drop(&mut self) {
        if self.connect_pending
            && let Some(handle) = self.handle.as_ref()
        {
            unsafe {
                CancelIoEx(handle.as_raw_handle(), &*self.overlapped);
                let mut transferred = 0;
                GetOverlappedResult(
                    handle.as_raw_handle(),
                    &*self.overlapped,
                    &mut transferred,
                    TRUE,
                );
            }
        }
    }
}

struct SidBuffer {
    storage: Vec<usize>,
}

impl SidBuffer {
    fn allocate(byte_len: usize) -> Self {
        let words = byte_len.div_ceil(std::mem::size_of::<usize>());
        Self {
            storage: vec![0; words],
        }
    }

    fn as_psid(&self) -> PSID {
        self.storage.as_ptr().cast_mut().cast()
    }
}

fn current_logon_sid() -> Result<SidBuffer, LocalIpcError> {
    let process = unsafe { GetCurrentProcess() };
    let mut token = null_mut();
    if unsafe { OpenProcessToken(process, TOKEN_QUERY, &mut token) } == FALSE {
        return Err(LocalIpcError::EndpointUnavailable);
    }
    let token = unsafe { OwnedHandle::from_raw_handle(token) };
    logon_sid_from_token(token.as_raw_handle())
}

fn logon_sid_from_process(process_id: u32) -> Result<SidBuffer, LocalIpcError> {
    let process = unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, FALSE, process_id) };
    if process.is_null() {
        return Err(LocalIpcError::PeerIdentityMismatch);
    }
    let process = unsafe { OwnedHandle::from_raw_handle(process) };
    let mut token = null_mut();
    if unsafe { OpenProcessToken(process.as_raw_handle(), TOKEN_QUERY, &mut token) } == FALSE {
        return Err(LocalIpcError::PeerIdentityMismatch);
    }
    let token = unsafe { OwnedHandle::from_raw_handle(token) };
    logon_sid_from_token(token.as_raw_handle()).map_err(|_| LocalIpcError::PeerIdentityMismatch)
}

fn logon_sid_from_token(
    token: windows_sys::Win32::Foundation::HANDLE,
) -> Result<SidBuffer, LocalIpcError> {
    let mut required = 0;
    unsafe {
        GetTokenInformation(token, TokenGroups, null_mut(), 0, &mut required);
    }
    if required == 0 || unsafe { GetLastError() } != ERROR_INSUFFICIENT_BUFFER {
        return Err(LocalIpcError::EndpointUnavailable);
    }
    let groups_storage = SidBuffer::allocate(required as usize);
    if unsafe {
        GetTokenInformation(
            token,
            TokenGroups,
            groups_storage.as_psid(),
            required,
            &mut required,
        )
    } == FALSE
    {
        return Err(LocalIpcError::EndpointUnavailable);
    }
    let groups = unsafe { &*(groups_storage.as_psid().cast::<TOKEN_GROUPS>()) };
    let first = groups.Groups.as_ptr();
    for index in 0..groups.GroupCount as usize {
        let group: SID_AND_ATTRIBUTES = unsafe { *first.add(index) };
        if group.Attributes & SE_GROUP_LOGON_ID as u32 == SE_GROUP_LOGON_ID as u32 {
            if unsafe { IsValidSid(group.Sid) } == FALSE {
                return Err(LocalIpcError::EndpointUnavailable);
            }
            let length = unsafe { GetLengthSid(group.Sid) };
            if length == 0 {
                return Err(LocalIpcError::EndpointUnavailable);
            }
            let sid = SidBuffer::allocate(length as usize);
            if unsafe { CopySid(length, sid.as_psid(), group.Sid) } == FALSE {
                return Err(LocalIpcError::EndpointUnavailable);
            }
            return Ok(sid);
        }
    }
    Err(LocalIpcError::EndpointUnavailable)
}

struct SecurityDescriptor(*mut c_void);

impl SecurityDescriptor {
    fn for_logon_sid(logon_sid: &SidBuffer) -> Result<Self, LocalIpcError> {
        let sid = sid_string(logon_sid)?;
        // Protected DACL: deny Network SID first, then grant the current logon
        // only data read/write, READ_CONTROL, and SYNCHRONIZE. Critically this
        // omits FILE_APPEND_DATA / FILE_CREATE_PIPE_INSTANCE.
        let sddl = wide_null(&security_descriptor_sddl(&sid));
        let mut descriptor = null_mut();
        if unsafe {
            ConvertStringSecurityDescriptorToSecurityDescriptorW(
                sddl.as_ptr(),
                SDDL_REVISION_1,
                &mut descriptor,
                null_mut(),
            )
        } == FALSE
            || descriptor.is_null()
        {
            return Err(LocalIpcError::EndpointUnavailable);
        }
        Ok(Self(descriptor))
    }

    fn for_service_lease() -> Result<Self, LocalIpcError> {
        // A protected empty DACL allows the creating agent to retain its
        // returned handle but prevents every later open. Even a process that
        // discovers the secret-derived name while the agent is running cannot
        // keep the lease object alive across agent shutdown.
        let sddl = wide_null("D:P");
        let mut descriptor = null_mut();
        if unsafe {
            ConvertStringSecurityDescriptorToSecurityDescriptorW(
                sddl.as_ptr(),
                SDDL_REVISION_1,
                &mut descriptor,
                null_mut(),
            )
        } == FALSE
            || descriptor.is_null()
        {
            return Err(LocalIpcError::EndpointUnavailable);
        }
        Ok(Self(descriptor))
    }
}

fn security_descriptor_sddl(logon_sid: &str) -> String {
    format!("D:P(D;;GA;;;NU)(A;;0x{CLIENT_DACL_ACCESS:08x};;;{logon_sid})")
}

impl Drop for SecurityDescriptor {
    fn drop(&mut self) {
        if !self.0.is_null() {
            unsafe {
                LocalFree(self.0);
            }
        }
    }
}

fn sid_string(sid: &SidBuffer) -> Result<String, LocalIpcError> {
    let mut pointer = null_mut();
    if unsafe { ConvertSidToStringSidW(sid.as_psid(), &mut pointer) } == FALSE || pointer.is_null()
    {
        return Err(LocalIpcError::EndpointUnavailable);
    }
    let mut length = 0;
    while unsafe { *pointer.add(length) } != 0 {
        length += 1;
    }
    let value = String::from_utf16(unsafe { std::slice::from_raw_parts(pointer, length) })
        .map_err(|_| LocalIpcError::EndpointUnavailable);
    unsafe {
        LocalFree(pointer.cast());
    }
    value
}

fn endpoint_pipe_name(capability: &[u8; ENDPOINT_CAPABILITY_BYTES]) -> Vec<u16> {
    capability_bound_name(NAMED_PIPE_PREFIX, ENDPOINT_NAME_CONTEXT, capability)
}

fn service_lease_name(secret: &[u8; ENDPOINT_CAPABILITY_BYTES]) -> Vec<u16> {
    capability_bound_name(SERVICE_LEASE_PREFIX, SERVICE_LEASE_CONTEXT, secret)
}

fn capability_bound_name(
    prefix: &str,
    context: &[u8],
    capability: &[u8; ENDPOINT_CAPABILITY_BYTES],
) -> Vec<u16> {
    let mut mac = Hmac::<Sha256>::new_from_slice(capability)
        .expect("a fixed-size endpoint capability is a valid HMAC key");
    mac.update(context);
    let digest = mac.finalize().into_bytes();
    let mut suffix = String::with_capacity(digest.len() * 2);
    for byte in digest {
        use std::fmt::Write as _;
        write!(&mut suffix, "{byte:02x}").expect("writing to a String cannot fail");
    }
    wide_null(&format!("{prefix}{suffix}"))
}

fn process_session_id(process_id: u32) -> Result<u32, LocalIpcError> {
    let mut session_id = 0;
    if unsafe {
        windows_sys::Win32::System::RemoteDesktop::ProcessIdToSessionId(process_id, &mut session_id)
    } == FALSE
    {
        return Err(LocalIpcError::EndpointUnavailable);
    }
    Ok(session_id)
}

fn open_pipe(pipe_name: &[u16]) -> Result<OwnedHandle, LocalIpcError> {
    for attempt in 0..2 {
        let raw = unsafe {
            CreateFileW(
                pipe_name.as_ptr(),
                CLIENT_DATA_ACCESS,
                0,
                null(),
                OPEN_EXISTING,
                CLIENT_OPEN_FLAGS,
                null_mut(),
            )
        };
        if raw != INVALID_HANDLE_VALUE {
            return Ok(unsafe { OwnedHandle::from_raw_handle(raw) });
        }
        let error = unsafe { GetLastError() };
        #[cfg(test)]
        eprintln!("DIAG open_pipe attempt={attempt} win32_error={error}");
        if attempt == 0
            && error == ERROR_PIPE_BUSY
            && unsafe { WaitNamedPipeW(pipe_name.as_ptr(), CONNECTION_IO_TIMEOUT_MS) } != FALSE
        {
            continue;
        }
        return Err(LocalIpcError::EndpointUnavailable);
    }
    Err(LocalIpcError::EndpointUnavailable)
}

fn verify_server_peer(
    pipe: windows_sys::Win32::Foundation::HANDLE,
    expected_sid: &SidBuffer,
) -> Result<(), LocalIpcError> {
    let mut peer_process = 0;
    let mut peer_session = 0;
    if unsafe { GetNamedPipeClientProcessId(pipe, &mut peer_process) } == FALSE
        || unsafe { GetNamedPipeClientSessionId(pipe, &mut peer_session) } == FALSE
    {
        return Err(LocalIpcError::PeerIdentityMismatch);
    }
    verify_peer_identity(peer_process, peer_session, expected_sid)
}

fn verify_client_peer(
    pipe: windows_sys::Win32::Foundation::HANDLE,
    expected_sid: &SidBuffer,
) -> Result<(), LocalIpcError> {
    let mut peer_process = 0;
    let mut peer_session = 0;
    if unsafe { GetNamedPipeServerProcessId(pipe, &mut peer_process) } == FALSE
        || unsafe { GetNamedPipeServerSessionId(pipe, &mut peer_session) } == FALSE
    {
        return Err(LocalIpcError::PeerIdentityMismatch);
    }
    verify_peer_identity(peer_process, peer_session, expected_sid)
}

fn verify_peer_identity(
    process_id: u32,
    session_id: u32,
    expected_sid: &SidBuffer,
) -> Result<(), LocalIpcError> {
    if process_id == 0 || session_id != process_session_id(unsafe { GetCurrentProcessId() })? {
        return Err(LocalIpcError::PeerIdentityMismatch);
    }
    let peer_sid = logon_sid_from_process(process_id)?;
    if unsafe { EqualSid(expected_sid.as_psid(), peer_sid.as_psid()) } == FALSE {
        return Err(LocalIpcError::PeerIdentityMismatch);
    }
    Ok(())
}

fn overlapped_io(
    handle: windows_sys::Win32::Foundation::HANDLE,
    start: impl FnOnce(*mut OVERLAPPED) -> i32,
    eof_on_broken_pipe: bool,
) -> io::Result<usize> {
    let event_raw = unsafe { CreateEventW(null(), FALSE, FALSE, null()) };
    if event_raw.is_null() {
        return Err(io::Error::other("local IPC event unavailable"));
    }
    let event = unsafe { OwnedHandle::from_raw_handle(event_raw) };
    let mut overlapped = OVERLAPPED {
        hEvent: event.as_raw_handle(),
        ..Default::default()
    };
    if start(&mut overlapped) != FALSE {
        return completed_overlapped_io(handle, &overlapped, eof_on_broken_pipe);
    }
    {
        let error = unsafe { GetLastError() };
        if eof_on_broken_pipe && matches!(error, ERROR_BROKEN_PIPE | ERROR_NO_DATA) {
            return Ok(0);
        }
        if error != ERROR_IO_PENDING {
            return Err(io::Error::from_raw_os_error(error as i32));
        }
    }
    let wait = unsafe { WaitForSingleObject(event.as_raw_handle(), CONNECTION_IO_TIMEOUT_MS) };
    if wait == WAIT_TIMEOUT {
        cancel_and_drain(handle, &overlapped);
        return Err(io::Error::new(
            io::ErrorKind::TimedOut,
            "local IPC operation timed out",
        ));
    }
    if wait != WAIT_OBJECT_0 {
        // The `OVERLAPPED` storage must remain alive until cancellation has
        // completed even when the wait primitive itself fails.
        cancel_and_drain(handle, &overlapped);
        return Err(io::Error::other("local IPC wait failed"));
    }
    completed_overlapped_io(handle, &overlapped, eof_on_broken_pipe)
}

fn completed_overlapped_io(
    handle: windows_sys::Win32::Foundation::HANDLE,
    overlapped: &OVERLAPPED,
    eof_on_broken_pipe: bool,
) -> io::Result<usize> {
    let mut transferred = 0;
    if unsafe { GetOverlappedResult(handle, overlapped, &mut transferred, FALSE) } == FALSE {
        let error = unsafe { GetLastError() };
        if eof_on_broken_pipe && matches!(error, ERROR_BROKEN_PIPE | ERROR_NO_DATA) {
            return Ok(0);
        }
        if error == ERROR_OPERATION_ABORTED {
            return Err(io::Error::new(
                io::ErrorKind::TimedOut,
                "local IPC operation cancelled",
            ));
        }
        return Err(io::Error::from_raw_os_error(error as i32));
    }
    Ok(transferred as usize)
}

fn cancel_and_drain(handle: windows_sys::Win32::Foundation::HANDLE, overlapped: &OVERLAPPED) {
    unsafe {
        CancelIoEx(handle, overlapped);
        let mut ignored = 0;
        GetOverlappedResult(handle, overlapped, &mut ignored, TRUE);
    }
}

fn wide_null(value: &str) -> Vec<u16> {
    value.encode_utf16().chain(std::iter::once(0)).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    const ENDPOINT_CAPABILITY: [u8; ENDPOINT_CAPABILITY_BYTES] = [0x31; ENDPOINT_CAPABILITY_BYTES];
    const ROTATED_ENDPOINT_CAPABILITY: [u8; ENDPOINT_CAPABILITY_BYTES] =
        [0x52; ENDPOINT_CAPABILITY_BYTES];
    const SERVICE_LEASE_SECRET: [u8; ENDPOINT_CAPABILITY_BYTES] = [0x73; ENDPOINT_CAPABILITY_BYTES];

    #[test]
    fn requirements_express_every_windows_transport_boundary() {
        assert_eq!(
            named_pipe_requirements(),
            WindowsNamedPipeRequirements {
                capability_bound_endpoint: true,
                current_logon_sid_dacl: true,
                deny_network: true,
                reject_cross_session_peers: true,
                single_server_instance: true,
                client_impersonation_disabled: true,
                message_size_limit: 64 * 1024,
            }
        );
    }

    #[test]
    fn client_rights_exclude_instance_creation_and_require_non_impersonating_sqos() {
        assert_eq!(SERVER_MAX_INSTANCES, 1);
        assert_eq!(CLIENT_DACL_ACCESS & FILE_APPEND_DATA, 0);
        assert_eq!(CLIENT_DATA_ACCESS & FILE_APPEND_DATA, 0);
        assert_ne!(CLIENT_OPEN_FLAGS & SECURITY_SQOS_PRESENT, 0);
        assert_ne!(CLIENT_OPEN_FLAGS & SECURITY_IDENTIFICATION, 0);
        assert!(!security_descriptor_sddl("S-1-5-5-1-2").contains("A;;GA;;;S-1-5-5"));
    }

    #[test]
    fn endpoint_name_is_capability_bound_and_rotation_changes_it() {
        let encoded = endpoint_pipe_name(&ENDPOINT_CAPABILITY);
        let name = String::from_utf16(&encoded[..encoded.len() - 1]).unwrap();
        assert!(name.starts_with(NAMED_PIPE_PREFIX));
        assert_eq!(name[NAMED_PIPE_PREFIX.len()..].len(), 64);
        assert!(
            name[NAMED_PIPE_PREFIX.len()..]
                .bytes()
                .all(|byte| byte.is_ascii_hexdigit())
        );
        assert_ne!(
            endpoint_pipe_name(&ENDPOINT_CAPABILITY),
            endpoint_pipe_name(&ROTATED_ENDPOINT_CAPABILITY)
        );
        assert!(!name.contains("31313131"));
    }

    #[test]
    fn dacl_can_be_built_for_the_current_logon_sid() {
        let sid = current_logon_sid().unwrap();
        let descriptor = SecurityDescriptor::for_logon_sid(&sid).unwrap();
        assert!(!descriptor.0.is_null());
        let lease_descriptor = SecurityDescriptor::for_service_lease().unwrap();
        assert!(!lease_descriptor.0.is_null());
    }


    #[cfg(test)]
    fn diag_token_groups() -> String {
        let process = unsafe { GetCurrentProcess() };
        let mut token = null_mut();
        if unsafe { OpenProcessToken(process, TOKEN_QUERY, &mut token) } == FALSE {
            return "open token failed".into();
        }
        let token = unsafe { OwnedHandle::from_raw_handle(token) };
        let mut required = 0;
        unsafe { GetTokenInformation(token.as_raw_handle(), TokenGroups, null_mut(), 0, &mut required); }
        let groups_storage = SidBuffer::allocate(required as usize);
        unsafe { GetTokenInformation(token.as_raw_handle(), TokenGroups, groups_storage.as_psid(), required, &mut required); }
        let groups = unsafe { &*(groups_storage.as_psid().cast::<TOKEN_GROUPS>()) };
        let first = groups.Groups.as_ptr();
        let mut out = Vec::new();
        for index in 0..groups.GroupCount as usize {
            let group: SID_AND_ATTRIBUTES = unsafe { *first.add(index) };
            let sid = sid_string_raw(group.Sid).unwrap_or_default();
            out.push(format!("{sid}:{:#x}", group.Attributes));
        }
        out.join(" ")
    }

    #[cfg(test)]
    fn sid_string_raw(sid: PSID) -> Option<String> {
        let mut pointer = null_mut();
        if unsafe { ConvertSidToStringSidW(sid, &mut pointer) } == FALSE { return None; }
        let mut length = 0;
        while unsafe { *pointer.add(length) } != 0 { length += 1; }
        let value = String::from_utf16(unsafe { std::slice::from_raw_parts(pointer, length) }).ok();
        unsafe { LocalFree(pointer.cast()); }
        value
    }

    #[test]
    fn credential_provisioning_is_serialized_per_logon_session() {
        eprintln!("DIAG token groups {}", diag_token_groups());
        let first = CredentialProvisioningLease::acquire()
            .unwrap_or_else(|error| panic!("DIAG first acquire failed: {error:?}"));
        let second = CredentialProvisioningLease::acquire().map(|_| "ok");
        assert!(matches!(
            second,
            Err(LocalIpcError::AlreadyRunning)
        ), "DIAG second acquire was not AlreadyRunning: {second:?}");
        drop(first);
        CredentialProvisioningLease::acquire()
            .unwrap_or_else(|error| panic!("DIAG third acquire failed: {error:?}"));
    }

    #[test]
    fn one_server_accepts_only_a_verified_same_logon_client() {
        let listener =
            UserScopedNamedPipeListener::bind_default(&ENDPOINT_CAPABILITY, &SERVICE_LEASE_SECRET)
                .unwrap();
        assert!(matches!(
            UserScopedNamedPipeListener::bind_default(
                &ROTATED_ENDPOINT_CAPABILITY,
                &SERVICE_LEASE_SECRET,
            ),
            Err(LocalIpcError::AlreadyRunning)
        ));
        assert!(matches!(
            connect_default(&ROTATED_ENDPOINT_CAPABILITY),
            Err(LocalIpcError::EndpointUnavailable)
        ));
        listener.set_nonblocking(true).unwrap();
        assert!(listener.try_accept().unwrap().is_none());
        let client = std::thread::spawn(|| connect_default(&ENDPOINT_CAPABILITY));
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(20);
        let mut server = loop {
            if let Some(stream) = listener.try_accept().unwrap() {
                break stream;
            }
            if std::time::Instant::now() > deadline {
                panic!("DIAG accept timed out; client finished={} result={:?}", client.is_finished(), if client.is_finished() { Some(client.join().map(|r| r.map(|_| "stream").map_err(|e| e))) } else { None });
            }
            std::thread::yield_now();
        };
        let mut client = client.join().unwrap().unwrap();
        client.write_all(b"c").unwrap();
        let mut byte = [0; 1];
        server.read_exact(&mut byte).unwrap();
        assert_eq!(byte, *b"c");

        drop(client);
        drop(server);
        let second_client = std::thread::spawn(|| connect_default(&ENDPOINT_CAPABILITY));
        let second_deadline = std::time::Instant::now() + std::time::Duration::from_secs(20);
        let second_server = loop {
            if let Some(stream) = listener.try_accept().unwrap() {
                break stream;
            }
            assert!(std::time::Instant::now() < second_deadline, "DIAG second loop timed out");
            std::thread::yield_now();
        };
        drop(second_client.join().unwrap().unwrap());
        drop(second_server);
    }

    #[test]
    fn rejected_peer_is_recycled_without_wedging_the_listener() {
        let listener =
            UserScopedNamedPipeListener::bind_default(&ENDPOINT_CAPABILITY, &SERVICE_LEASE_SECRET)
                .unwrap();
        listener.set_nonblocking(true).unwrap();
        let rejected_client = std::thread::spawn(|| connect_default(&ENDPOINT_CAPABILITY));
        let mut did_reject = false;
        let reject_deadline = std::time::Instant::now() + std::time::Duration::from_secs(20);
        while !did_reject {
            assert!(std::time::Instant::now() < reject_deadline, "DIAG reject loop timed out; client finished={}", rejected_client.is_finished());
            let outcome = listener.accept_with_verifier(0, |_| {
                did_reject = true;
                Err(LocalIpcError::PeerIdentityMismatch)
            });
            assert!(matches!(outcome, Ok(None)));
            std::thread::yield_now();
        }
        drop(rejected_client.join().unwrap().unwrap());

        let accepted_client = std::thread::spawn(|| connect_default(&ENDPOINT_CAPABILITY));
        let accept_deadline = std::time::Instant::now() + std::time::Duration::from_secs(20);
        let accepted_server = loop {
            if let Some(stream) = listener.try_accept().unwrap() {
                break stream;
            }
            assert!(std::time::Instant::now() < accept_deadline, "DIAG accepted loop timed out; client finished={}", accepted_client.is_finished());
            std::thread::yield_now();
        };
        drop(accepted_client.join().unwrap().unwrap());
        drop(accepted_server);
    }
}
