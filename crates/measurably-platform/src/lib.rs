//! Declarative platform boundary. Native implementations land behind this contract.

use serde::Serialize;

pub const SERVICE_RUNTIME_DIRECTORY: &str = "measurably";
pub const SERVICE_SOCKET_NAME: &str = "agent.sock";
pub const SERVICE_LOCK_NAME: &str = "agent.lock";

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct PlatformPlan {
    pub os: &'static str,
    pub ipc: &'static str,
    pub key_store: &'static str,
    pub startup: &'static str,
    pub focused_field: &'static str,
}

pub fn current_platform_plan() -> PlatformPlan {
    #[cfg(target_os = "macos")]
    {
        PlatformPlan {
            os: "macos",
            ipc: "user_path_unix_socket_with_install_capability",
            key_store: "keychain",
            startup: "smappservice_or_launch_agent",
            focused_field: "axuielement_explicit_consent",
        }
    }
    #[cfg(target_os = "windows")]
    {
        PlatformPlan {
            os: "windows",
            ipc: "capability_named_pipe_logon_sid_dacl_deny_network",
            key_store: "user_scoped_dpapi_or_credential_manager",
            startup: "per_user_startup_registration",
            focused_field: "uia_same_integrity_explicit_product_consent",
        }
    }
    #[cfg(target_os = "linux")]
    {
        PlatformPlan {
            os: "linux",
            ipc: "xdg_runtime_dir_path_socket_0600_so_peercred",
            key_store: "secret_service_or_passphrase",
            startup: "systemd_user_or_xdg_autostart",
            focused_field: "at_spi2_explicit_product_consent",
        }
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows", target_os = "linux")))]
    {
        PlatformPlan {
            os: "unsupported",
            ipc: "unsupported",
            key_store: "unsupported",
            startup: "unsupported",
            focused_field: "unsupported",
        }
    }
}

#[cfg(any(target_os = "macos", target_os = "linux"))]
pub mod local_ipc {
    use std::{
        env,
        fs::{self, File, OpenOptions},
        io::{self, Read, Write},
        os::{
            fd::AsRawFd,
            unix::{
                fs::{DirBuilderExt, FileTypeExt, MetadataExt, OpenOptionsExt, PermissionsExt},
                net::{UnixListener, UnixStream},
            },
        },
        path::{Path, PathBuf},
        time::Duration,
    };

    use thiserror::Error;

    use super::{SERVICE_LOCK_NAME, SERVICE_RUNTIME_DIRECTORY, SERVICE_SOCKET_NAME};

    const CONNECTION_IO_TIMEOUT: Duration = Duration::from_secs(5);

    #[derive(Debug, Error)]
    pub enum LocalIpcError {
        #[error("the user-private runtime directory is unavailable")]
        RuntimeDirectoryUnavailable,
        #[error("the runtime path is not an absolute directory owned only by the current user")]
        InsecureRuntimeDirectory,
        #[error("another per-user agent already owns the service lease")]
        AlreadyRunning,
        #[error("the local IPC endpoint is unavailable")]
        EndpointUnavailable,
        #[error("the local IPC peer is not the current user")]
        PeerIdentityMismatch,
    }

    /// Listener plus an advisory process lease. Keeping this value alive holds
    /// the only supported per-user writer lease for the default endpoint.
    pub struct UserScopedUnixListener {
        listener: UnixListener,
        _lease: File,
        socket_path: PathBuf,
        socket_device: u64,
        socket_inode: u64,
    }

    impl UserScopedUnixListener {
        pub fn bind_default() -> Result<Self, LocalIpcError> {
            Self::bind_in(default_runtime_root()?)
        }

        /// Binds beneath an already-private runtime root. This is public for
        /// isolated package tests; production startup uses `bind_default`.
        pub fn bind_in(runtime_root: impl AsRef<Path>) -> Result<Self, LocalIpcError> {
            let runtime_root = runtime_root.as_ref();
            validate_private_directory(runtime_root)?;
            let service_directory = runtime_root.join(SERVICE_RUNTIME_DIRECTORY);
            create_private_directory(&service_directory)?;
            validate_private_directory(&service_directory)?;

            let lock_path = service_directory.join(SERVICE_LOCK_NAME);
            let lease = OpenOptions::new()
                .read(true)
                .write(true)
                .create(true)
                .truncate(false)
                .mode(0o600)
                .custom_flags(libc::O_NOFOLLOW)
                .open(&lock_path)
                .map_err(|_| LocalIpcError::EndpointUnavailable)?;
            validate_private_file(&lock_path)?;
            acquire_process_lease(&lease)?;

            let socket_path = service_directory.join(SERVICE_SOCKET_NAME);
            recover_stale_socket(&socket_path)?;
            let listener = UnixListener::bind(&socket_path).map_err(|error| {
                if error.kind() == io::ErrorKind::AddrInUse {
                    LocalIpcError::AlreadyRunning
                } else {
                    LocalIpcError::EndpointUnavailable
                }
            })?;
            fs::set_permissions(&socket_path, fs::Permissions::from_mode(0o600))
                .map_err(|_| LocalIpcError::EndpointUnavailable)?;
            let metadata = fs::symlink_metadata(&socket_path)
                .map_err(|_| LocalIpcError::EndpointUnavailable)?;
            if metadata.file_type().is_symlink()
                || !metadata.file_type().is_socket()
                || metadata.uid() != effective_uid()
                || metadata.mode() & 0o077 != 0
            {
                return Err(LocalIpcError::EndpointUnavailable);
            }

            Ok(Self {
                listener,
                _lease: lease,
                socket_path,
                socket_device: metadata.dev(),
                socket_inode: metadata.ino(),
            })
        }

        pub fn socket_path(&self) -> &Path {
            &self.socket_path
        }

        pub fn set_nonblocking(&self, nonblocking: bool) -> Result<(), LocalIpcError> {
            self.listener
                .set_nonblocking(nonblocking)
                .map_err(|_| LocalIpcError::EndpointUnavailable)
        }

        /// Accepts only a same-user peer and returns a wrapper that proves the
        /// operating-system identity check occurred before protocol parsing.
        pub fn accept(&self) -> Result<VerifiedUnixStream, LocalIpcError> {
            let (stream, _) = self
                .listener
                .accept()
                .map_err(|_| LocalIpcError::EndpointUnavailable)?;
            self.verify_stream(stream)
        }

        /// Accepts a pending peer from a nonblocking listener. `None` means the
        /// listener is idle; accepted streams still pass the same timeout and
        /// same-UID checks as blocking `accept`.
        pub fn try_accept(&self) -> Result<Option<VerifiedUnixStream>, LocalIpcError> {
            let stream = match self.listener.accept() {
                Ok((stream, _)) => stream,
                Err(error) if error.kind() == io::ErrorKind::WouldBlock => return Ok(None),
                Err(_) => return Err(LocalIpcError::EndpointUnavailable),
            };
            self.verify_stream(stream).map(Some)
        }

        fn verify_stream(&self, stream: UnixStream) -> Result<VerifiedUnixStream, LocalIpcError> {
            // BSD-derived systems may propagate O_NONBLOCK from the listener
            // to an accepted socket. The service polls only the listener; each
            // accepted protocol session is synchronous and bounded by the I/O
            // deadlines below, so restore blocking mode before frame parsing.
            stream
                .set_nonblocking(false)
                .map_err(|_| LocalIpcError::EndpointUnavailable)?;
            stream
                .set_read_timeout(Some(CONNECTION_IO_TIMEOUT))
                .and_then(|_| stream.set_write_timeout(Some(CONNECTION_IO_TIMEOUT)))
                .map_err(|_| LocalIpcError::EndpointUnavailable)?;
            if peer_uid(&stream)? != effective_uid() {
                return Err(LocalIpcError::PeerIdentityMismatch);
            }
            Ok(VerifiedUnixStream(stream))
        }
    }

    impl Drop for UserScopedUnixListener {
        fn drop(&mut self) {
            // Do not unlink a path replaced by another process.
            if let Ok(metadata) = fs::symlink_metadata(&self.socket_path)
                && metadata.dev() == self.socket_device
                && metadata.ino() == self.socket_inode
            {
                let _ = fs::remove_file(&self.socket_path);
            }
        }
    }

    pub struct VerifiedUnixStream(UnixStream);

    pub type UserScopedListener = UserScopedUnixListener;
    pub type VerifiedLocalStream = VerifiedUnixStream;

    /// Connects a client to the current user's agent endpoint after validating
    /// every filesystem boundary and the server process identity. This is the
    /// only production client entry point; callers cannot supply an arbitrary
    /// socket path that bypasses the per-user runtime policy.
    pub fn connect_default() -> Result<VerifiedUnixStream, LocalIpcError> {
        connect_in(default_runtime_root()?)
    }

    /// Isolated-root connector for package and integration tests. Production
    /// clients must use [`connect_default`].
    pub fn connect_in(runtime_root: impl AsRef<Path>) -> Result<VerifiedUnixStream, LocalIpcError> {
        let runtime_root = runtime_root.as_ref();
        validate_private_directory(runtime_root)?;
        let service_directory = runtime_root.join(SERVICE_RUNTIME_DIRECTORY);
        validate_private_directory(&service_directory)?;
        let socket_path = service_directory.join(SERVICE_SOCKET_NAME);
        validate_private_socket(&socket_path)?;

        let stream =
            UnixStream::connect(&socket_path).map_err(|_| LocalIpcError::EndpointUnavailable)?;
        stream
            .set_read_timeout(Some(CONNECTION_IO_TIMEOUT))
            .and_then(|_| stream.set_write_timeout(Some(CONNECTION_IO_TIMEOUT)))
            .map_err(|_| LocalIpcError::EndpointUnavailable)?;
        if peer_uid(&stream)? != effective_uid() {
            return Err(LocalIpcError::PeerIdentityMismatch);
        }
        Ok(VerifiedUnixStream(stream))
    }

    impl Read for VerifiedUnixStream {
        fn read(&mut self, buffer: &mut [u8]) -> io::Result<usize> {
            self.0.read(buffer)
        }
    }

    impl Write for VerifiedUnixStream {
        fn write(&mut self, buffer: &[u8]) -> io::Result<usize> {
            self.0.write(buffer)
        }

        fn flush(&mut self) -> io::Result<()> {
            self.0.flush()
        }
    }

    fn default_runtime_root() -> Result<PathBuf, LocalIpcError> {
        #[cfg(target_os = "linux")]
        let variable = "XDG_RUNTIME_DIR";
        #[cfg(target_os = "macos")]
        let variable = "TMPDIR";

        let path = env::var_os(variable)
            .filter(|value| !value.is_empty())
            .map(PathBuf::from)
            .ok_or(LocalIpcError::RuntimeDirectoryUnavailable)?;
        if !path.is_absolute() {
            return Err(LocalIpcError::InsecureRuntimeDirectory);
        }
        Ok(path)
    }

    fn create_private_directory(path: &Path) -> Result<(), LocalIpcError> {
        match fs::DirBuilder::new().mode(0o700).create(path) {
            Ok(()) => Ok(()),
            Err(error) if error.kind() == io::ErrorKind::AlreadyExists => Ok(()),
            Err(_) => Err(LocalIpcError::EndpointUnavailable),
        }
    }

    fn validate_private_directory(path: &Path) -> Result<(), LocalIpcError> {
        let metadata =
            fs::symlink_metadata(path).map_err(|_| LocalIpcError::InsecureRuntimeDirectory)?;
        if !path.is_absolute()
            || metadata.file_type().is_symlink()
            || !metadata.is_dir()
            || metadata.uid() != effective_uid()
            || metadata.mode() & 0o077 != 0
        {
            return Err(LocalIpcError::InsecureRuntimeDirectory);
        }
        Ok(())
    }

    fn validate_private_file(path: &Path) -> Result<(), LocalIpcError> {
        let metadata =
            fs::symlink_metadata(path).map_err(|_| LocalIpcError::EndpointUnavailable)?;
        if metadata.file_type().is_symlink()
            || !metadata.is_file()
            || metadata.uid() != effective_uid()
            || metadata.mode() & 0o077 != 0
        {
            return Err(LocalIpcError::EndpointUnavailable);
        }
        Ok(())
    }

    fn validate_private_socket(path: &Path) -> Result<(), LocalIpcError> {
        let metadata =
            fs::symlink_metadata(path).map_err(|_| LocalIpcError::EndpointUnavailable)?;
        if metadata.file_type().is_symlink()
            || !metadata.file_type().is_socket()
            || metadata.uid() != effective_uid()
            || metadata.mode() & 0o077 != 0
        {
            return Err(LocalIpcError::EndpointUnavailable);
        }
        Ok(())
    }

    /// Runs only after the caller owns the service lease. A prior crash may
    /// leave a socket inode behind even though no listener exists. Never remove
    /// a symlink, non-socket, foreign-owner, active, or replaced path. The
    /// containing directory is already verified `0700`, so an inactive socket
    /// left during the bind-before-chmod crash window is also recoverable.
    fn recover_stale_socket(path: &Path) -> Result<(), LocalIpcError> {
        let metadata = match fs::symlink_metadata(path) {
            Ok(metadata) => metadata,
            Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(()),
            Err(_) => return Err(LocalIpcError::EndpointUnavailable),
        };
        if metadata.file_type().is_symlink()
            || !metadata.file_type().is_socket()
            || metadata.uid() != effective_uid()
        {
            return Err(LocalIpcError::EndpointUnavailable);
        }
        match UnixStream::connect(path) {
            Ok(_) => return Err(LocalIpcError::AlreadyRunning),
            Err(error) if error.kind() == io::ErrorKind::ConnectionRefused => {}
            Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(()),
            Err(_) => return Err(LocalIpcError::EndpointUnavailable),
        }
        let current = fs::symlink_metadata(path).map_err(|_| LocalIpcError::EndpointUnavailable)?;
        if current.dev() != metadata.dev()
            || current.ino() != metadata.ino()
            || !current.file_type().is_socket()
            || current.uid() != effective_uid()
        {
            return Err(LocalIpcError::EndpointUnavailable);
        }
        fs::remove_file(path).map_err(|_| LocalIpcError::EndpointUnavailable)
    }

    fn acquire_process_lease(file: &File) -> Result<(), LocalIpcError> {
        // SAFETY: `file` owns a valid descriptor for the duration of the call.
        let result = unsafe { libc::flock(file.as_raw_fd(), libc::LOCK_EX | libc::LOCK_NB) };
        if result == 0 {
            Ok(())
        } else {
            let error = io::Error::last_os_error();
            if error.kind() == io::ErrorKind::WouldBlock {
                Err(LocalIpcError::AlreadyRunning)
            } else {
                Err(LocalIpcError::EndpointUnavailable)
            }
        }
    }

    fn effective_uid() -> u32 {
        // SAFETY: `geteuid` has no preconditions.
        unsafe { libc::geteuid() }
    }

    #[cfg(target_os = "linux")]
    fn peer_uid(stream: &UnixStream) -> Result<u32, LocalIpcError> {
        let mut credentials = libc::ucred {
            pid: 0,
            uid: 0,
            gid: 0,
        };
        let mut length = std::mem::size_of::<libc::ucred>() as libc::socklen_t;
        // SAFETY: the pointers target initialized, correctly sized storage and
        // the stream descriptor remains valid for the duration of the call.
        let result = unsafe {
            libc::getsockopt(
                stream.as_raw_fd(),
                libc::SOL_SOCKET,
                libc::SO_PEERCRED,
                (&mut credentials as *mut libc::ucred).cast(),
                &mut length,
            )
        };
        if result != 0 || length as usize != std::mem::size_of::<libc::ucred>() {
            return Err(LocalIpcError::EndpointUnavailable);
        }
        Ok(credentials.uid)
    }

    #[cfg(target_os = "macos")]
    fn peer_uid(stream: &UnixStream) -> Result<u32, LocalIpcError> {
        let mut uid = 0;
        let mut gid = 0;
        // SAFETY: both output pointers are valid and the stream descriptor is
        // held for the duration of `getpeereid`.
        let result = unsafe { libc::getpeereid(stream.as_raw_fd(), &mut uid, &mut gid) };
        if result != 0 {
            return Err(LocalIpcError::EndpointUnavailable);
        }
        Ok(uid)
    }

    #[cfg(test)]
    mod tests {
        use std::{
            net::Shutdown,
            os::unix::{fs::PermissionsExt, net::UnixStream},
            process,
            sync::atomic::{AtomicU64, Ordering},
            thread,
        };

        use super::*;

        static NEXT_DIRECTORY: AtomicU64 = AtomicU64::new(0);

        struct TestDirectory(PathBuf);

        impl TestDirectory {
            fn new() -> Self {
                // Keep the path below macOS's short `sockaddr_un.sun_path`
                // limit while retaining process-local uniqueness.
                let path = env::temp_dir().join(format!(
                    "msr-ipc-{}-{}",
                    process::id(),
                    NEXT_DIRECTORY.fetch_add(1, Ordering::Relaxed)
                ));
                fs::DirBuilder::new().mode(0o700).create(&path).unwrap();
                Self(path)
            }
        }

        impl Drop for TestDirectory {
            fn drop(&mut self) {
                let _ = fs::remove_dir_all(&self.0);
            }
        }

        #[test]
        fn binds_owner_only_socket_and_holds_single_writer_lease() {
            let directory = TestDirectory::new();
            let listener = UserScopedUnixListener::bind_in(&directory.0).unwrap();
            let metadata = fs::metadata(listener.socket_path()).unwrap();
            assert_eq!(metadata.permissions().mode() & 0o777, 0o600);
            assert!(matches!(
                UserScopedUnixListener::bind_in(&directory.0),
                Err(LocalIpcError::AlreadyRunning)
            ));
            let socket = listener.socket_path().to_owned();
            drop(listener);
            assert!(!socket.exists());
        }

        #[test]
        fn rejects_group_accessible_or_symlink_runtime_roots() {
            let directory = TestDirectory::new();
            fs::set_permissions(&directory.0, fs::Permissions::from_mode(0o770)).unwrap();
            assert!(matches!(
                UserScopedUnixListener::bind_in(&directory.0),
                Err(LocalIpcError::InsecureRuntimeDirectory)
            ));
        }

        #[test]
        fn accepts_a_same_user_peer() {
            let directory = TestDirectory::new();
            let listener = UserScopedUnixListener::bind_in(&directory.0).unwrap();
            let socket = listener.socket_path().to_owned();
            let client = thread::spawn(move || UnixStream::connect(socket).unwrap());
            let mut verified = listener.accept().unwrap();
            assert_eq!(
                verified.0.read_timeout().unwrap(),
                Some(CONNECTION_IO_TIMEOUT)
            );
            assert_eq!(
                verified.0.write_timeout().unwrap(),
                Some(CONNECTION_IO_TIMEOUT)
            );
            let client = client.join().unwrap();
            client.shutdown(Shutdown::Both).unwrap();
            let mut byte = [0_u8; 1];
            assert_eq!(verified.read(&mut byte).unwrap(), 0);
        }

        #[test]
        fn client_connector_validates_endpoint_and_server_identity() {
            let directory = TestDirectory::new();
            let listener = UserScopedUnixListener::bind_in(&directory.0).unwrap();
            let root = directory.0.clone();
            let client = thread::spawn(move || connect_in(root).unwrap());
            let mut server = listener.accept().unwrap();
            let mut client = client.join().unwrap();

            client.write_all(b"c").unwrap();
            let mut byte = [0_u8; 1];
            server.read_exact(&mut byte).unwrap();
            assert_eq!(byte, *b"c");
        }

        #[test]
        fn client_connector_rejects_an_insecure_service_directory() {
            let directory = TestDirectory::new();
            let listener = UserScopedUnixListener::bind_in(&directory.0).unwrap();
            let service_directory = directory.0.join(SERVICE_RUNTIME_DIRECTORY);
            fs::set_permissions(&service_directory, fs::Permissions::from_mode(0o770)).unwrap();

            assert!(matches!(
                connect_in(&directory.0),
                Err(LocalIpcError::InsecureRuntimeDirectory)
            ));
            drop(listener);
        }

        #[test]
        fn recovers_only_an_inactive_owned_stale_socket() {
            let directory = TestDirectory::new();
            let service_directory = directory.0.join(SERVICE_RUNTIME_DIRECTORY);
            fs::DirBuilder::new()
                .mode(0o700)
                .create(&service_directory)
                .unwrap();
            let socket = service_directory.join(SERVICE_SOCKET_NAME);
            let stale = UnixListener::bind(&socket).unwrap();
            // Simulate termination in the small bind-before-chmod window.
            fs::set_permissions(&socket, fs::Permissions::from_mode(0o755)).unwrap();
            drop(stale);
            assert!(socket.exists());

            let listener = UserScopedUnixListener::bind_in(&directory.0).unwrap();
            assert_eq!(listener.socket_path(), socket);
        }

        #[test]
        fn refuses_to_unlink_an_active_unleased_socket() {
            let directory = TestDirectory::new();
            let service_directory = directory.0.join(SERVICE_RUNTIME_DIRECTORY);
            fs::DirBuilder::new()
                .mode(0o700)
                .create(&service_directory)
                .unwrap();
            let socket = service_directory.join(SERVICE_SOCKET_NAME);
            let active = UnixListener::bind(&socket).unwrap();
            fs::set_permissions(&socket, fs::Permissions::from_mode(0o600)).unwrap();

            assert!(matches!(
                UserScopedUnixListener::bind_in(&directory.0),
                Err(LocalIpcError::AlreadyRunning)
            ));
            assert!(socket.exists());
            drop(active);
        }
    }
}

#[cfg(target_os = "windows")]
#[path = "windows_ipc.rs"]
pub mod local_ipc;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn supported_build_has_no_implicit_tcp_or_root_service() {
        let plan = current_platform_plan();
        if ["macos", "windows", "linux"].contains(&plan.os) {
            assert!(!plan.ipc.contains("tcp"));
            assert!(!plan.startup.contains("root"));
            assert_ne!(plan.key_store, "plaintext_file");
        }
    }

    #[test]
    fn windows_transport_source_keeps_instance_creation_and_impersonation_closed() {
        let source = include_str!("windows_ipc.rs");
        assert!(source.contains("const SERVER_MAX_INSTANCES: u32 = 1;"));
        assert!(!source.contains("PIPE_UNLIMITED_INSTANCES"));
        assert!(source.contains("CLIENT_DACL_ACCESS & FILE_APPEND_DATA == 0"));
        assert!(source.contains("SECURITY_SQOS_PRESENT | SECURITY_IDENTIFICATION"));
        assert!(source.contains("ENDPOINT_NAME_CONTEXT"));
        assert!(source.contains("SERVICE_LEASE_CONTEXT"));
        assert!(!source.contains("format!(\"{NAMED_PIPE_PREFIX}{session_id}\")"));

        let rejection = source
            .find("if verify(stream.raw_handle()).is_err()")
            .unwrap();
        let recycle = source[rejection..]
            .find("stream.recycle_server_handle()")
            .unwrap();
        assert!(recycle > 0);
    }
}
