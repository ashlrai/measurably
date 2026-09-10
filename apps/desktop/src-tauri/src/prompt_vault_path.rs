//! Filesystem boundary and cross-process mutation lease for the prompt vault.
//!
//! SQLite must not be allowed to follow a replaced database, sidecar, or lock
//! path. The lock also serializes first-key creation across app processes.

use std::{
    ffi::OsString,
    fs::{self, File, OpenOptions},
    io::ErrorKind,
    path::{Component, Path, PathBuf},
};

const SQLITE_SIDECAR_SUFFIXES: [&str; 3] = ["-wal", "-shm", "-journal"];

pub(crate) struct VaultMutationLease {
    file: File,
    #[cfg(target_os = "windows")]
    overlapped: Box<windows_sys::Win32::System::IO::OVERLAPPED>,
}

pub(crate) fn prepare_directory(path: &Path) -> Result<(), ()> {
    validate_shape(path)?;
    let parent = path.parent().ok_or(())?;
    if parent.exists() {
        validate_parent(path)?;
    } else {
        fs::create_dir_all(parent).map_err(|_| ())?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(parent, fs::Permissions::from_mode(0o700)).map_err(|_| ())?;
        }
    }
    validate_parent(path)
}

pub(crate) fn prepare(path: &Path) -> Result<(), ()> {
    preflight(path)?;
    match secure_create(path) {
        Ok(file) => validate_file(&file.metadata().map_err(|_| ())?),
        Err(error) if error.kind() == ErrorKind::AlreadyExists => validate_existing(path),
        Err(_) => Err(()),
    }
}

pub(crate) fn preflight(path: &Path) -> Result<(), ()> {
    validate_shape(path)?;
    validate_ancestors(path)?;
    validate_parent(path)?;
    validate_existing(path)?;
    for sidecar in sqlite_sidecars(path) {
        validate_existing(&sidecar)?;
    }
    Ok(())
}

pub(crate) fn acquire_mutation_lease(path: &Path) -> Result<VaultMutationLease, ()> {
    prepare_directory(path)?;
    let lock_path = sibling_with_suffix(path, ".lock");
    let file = secure_open_lock(&lock_path)?;
    validate_file(&file.metadata().map_err(|_| ())?)?;
    lock_file(file)
}

/// Removes the encrypted database and SQLite sidecars after the credential key
/// has been revoked. The content-free lock file is deliberately retained.
pub(crate) fn remove_encrypted_files(path: &Path) -> Result<(), ()> {
    preflight(path)?;
    for candidate in std::iter::once(path.to_path_buf()).chain(sqlite_sidecars(path)) {
        match fs::remove_file(candidate) {
            Ok(()) => {}
            Err(error) if error.kind() == ErrorKind::NotFound => {}
            Err(_) => return Err(()),
        }
    }
    Ok(())
}

fn validate_shape(path: &Path) -> Result<(), ()> {
    if !path.is_absolute()
        || path.file_name().is_none()
        || path
            .components()
            .any(|component| matches!(component, Component::CurDir | Component::ParentDir))
    {
        return Err(());
    }
    Ok(())
}

#[cfg(unix)]
fn validate_ancestors(path: &Path) -> Result<(), ()> {
    use std::os::unix::fs::MetadataExt;
    const STICKY_BIT: u32 = 0o1000;
    let mut current = PathBuf::new();
    for component in path.parent().ok_or(())?.components() {
        current.push(component.as_os_str());
        let metadata = fs::symlink_metadata(&current).map_err(|_| ())?;
        let trusted_owner = metadata.uid() == 0 || metadata.uid() == effective_uid();
        let writable_by_others = metadata.mode() & 0o022 != 0;
        let trusted_sticky = metadata.uid() == 0 && metadata.mode() & STICKY_BIT != 0;
        if !metadata.is_dir()
            || metadata.file_type().is_symlink()
            || !trusted_owner
            || (writable_by_others && !trusted_sticky)
        {
            return Err(());
        }
    }
    Ok(())
}

#[cfg(target_os = "windows")]
fn validate_ancestors(path: &Path) -> Result<(), ()> {
    use std::os::windows::fs::MetadataExt;
    const REPARSE_POINT: u32 = 0x0000_0400;
    let mut current = PathBuf::new();
    for component in path.parent().ok_or(())?.components() {
        current.push(component.as_os_str());
        let metadata = fs::symlink_metadata(&current).map_err(|_| ())?;
        if !metadata.is_dir() || metadata.file_attributes() & REPARSE_POINT != 0 {
            return Err(());
        }
    }
    Ok(())
}

fn validate_parent(path: &Path) -> Result<(), ()> {
    let metadata = fs::symlink_metadata(path.parent().ok_or(())?).map_err(|_| ())?;
    if !metadata.is_dir() || metadata.file_type().is_symlink() {
        return Err(());
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        if metadata.uid() != effective_uid() || metadata.mode() & 0o777 != 0o700 {
            return Err(());
        }
    }
    Ok(())
}

fn validate_existing(path: &Path) -> Result<(), ()> {
    match fs::symlink_metadata(path) {
        Ok(metadata) => validate_file(&metadata),
        Err(error) if error.kind() == ErrorKind::NotFound => Ok(()),
        Err(_) => Err(()),
    }
}

fn validate_file(metadata: &fs::Metadata) -> Result<(), ()> {
    if !metadata.is_file() || metadata.file_type().is_symlink() {
        return Err(());
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        if metadata.uid() != effective_uid()
            || metadata.mode() & 0o777 != 0o600
            || metadata.nlink() != 1
        {
            return Err(());
        }
    }
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::fs::MetadataExt;
        const REPARSE_POINT: u32 = 0x0000_0400;
        if metadata.file_attributes() & REPARSE_POINT != 0 {
            return Err(());
        }
    }
    Ok(())
}

fn sqlite_sidecars(path: &Path) -> impl Iterator<Item = PathBuf> + '_ {
    SQLITE_SIDECAR_SUFFIXES
        .into_iter()
        .map(|suffix| sibling_with_suffix(path, suffix))
}

fn sibling_with_suffix(path: &Path, suffix: &str) -> PathBuf {
    let mut value = OsString::from(path.as_os_str());
    value.push(suffix);
    PathBuf::from(value)
}

#[cfg(unix)]
fn secure_create(path: &Path) -> std::io::Result<File> {
    use std::os::unix::fs::OpenOptionsExt;
    OpenOptions::new()
        .write(true)
        .create_new(true)
        .mode(0o600)
        .custom_flags(libc::O_NOFOLLOW)
        .open(path)
}

#[cfg(target_os = "windows")]
fn secure_create(path: &Path) -> std::io::Result<File> {
    OpenOptions::new().write(true).create_new(true).open(path)
}

#[cfg(unix)]
fn secure_open_lock(path: &Path) -> Result<File, ()> {
    use std::os::unix::fs::OpenOptionsExt;
    OpenOptions::new()
        .read(true)
        .write(true)
        .create(true)
        .mode(0o600)
        .custom_flags(libc::O_NOFOLLOW)
        .open(path)
        .map_err(|_| ())
}

#[cfg(target_os = "windows")]
fn secure_open_lock(path: &Path) -> Result<File, ()> {
    OpenOptions::new()
        .read(true)
        .write(true)
        .create(true)
        .open(path)
        .map_err(|_| ())
}

#[cfg(unix)]
fn lock_file(file: File) -> Result<VaultMutationLease, ()> {
    use std::os::fd::AsRawFd;
    // SAFETY: flock only observes the valid descriptor owned by `file`.
    if unsafe { libc::flock(file.as_raw_fd(), libc::LOCK_EX | libc::LOCK_NB) } != 0 {
        return Err(());
    }
    Ok(VaultMutationLease { file })
}

#[cfg(target_os = "windows")]
fn lock_file(file: File) -> Result<VaultMutationLease, ()> {
    use std::os::windows::io::AsRawHandle;
    use windows_sys::Win32::Storage::FileSystem::{
        LOCKFILE_EXCLUSIVE_LOCK, LOCKFILE_FAIL_IMMEDIATELY, LockFileEx,
    };
    let mut overlapped = Box::new(windows_sys::Win32::System::IO::OVERLAPPED::default());
    let success = unsafe {
        LockFileEx(
            file.as_raw_handle(),
            LOCKFILE_EXCLUSIVE_LOCK | LOCKFILE_FAIL_IMMEDIATELY,
            0,
            u32::MAX,
            u32::MAX,
            overlapped.as_mut(),
        )
    };
    if success == 0 {
        return Err(());
    }
    Ok(VaultMutationLease { file, overlapped })
}

#[cfg(unix)]
impl Drop for VaultMutationLease {
    fn drop(&mut self) {
        use std::os::fd::AsRawFd;
        // SAFETY: the descriptor remains valid until after Drop completes.
        let _ = unsafe { libc::flock(self.file.as_raw_fd(), libc::LOCK_UN) };
    }
}

#[cfg(target_os = "windows")]
impl Drop for VaultMutationLease {
    fn drop(&mut self) {
        use std::os::windows::io::AsRawHandle;
        use windows_sys::Win32::Storage::FileSystem::UnlockFileEx;
        let _ = unsafe {
            UnlockFileEx(
                self.file.as_raw_handle(),
                0,
                u32::MAX,
                u32::MAX,
                self.overlapped.as_mut(),
            )
        };
    }
}

#[cfg(unix)]
fn effective_uid() -> u32 {
    // SAFETY: geteuid has no preconditions and does not touch memory.
    unsafe { libc::geteuid() }
}

#[cfg(all(test, unix))]
mod tests {
    use std::os::unix::fs::{PermissionsExt, symlink};

    use super::*;

    fn test_dir(name: &str) -> PathBuf {
        let root = std::env::temp_dir().canonicalize().unwrap().join(format!(
            "measurably-prompt-vault-path-{}-{name}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir(&root).unwrap();
        fs::set_permissions(&root, fs::Permissions::from_mode(0o700)).unwrap();
        root
    }

    #[test]
    fn mutation_lease_is_exclusive_across_file_handles() {
        let root = test_dir("lease");
        let path = root.join("prompt-vault.db");
        let first = acquire_mutation_lease(&path).unwrap();
        assert!(acquire_mutation_lease(&path).is_err());
        drop(first);
        assert!(acquire_mutation_lease(&path).is_ok());
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn preflight_rejects_database_and_sidecar_symlinks() {
        let root = test_dir("links");
        let path = root.join("prompt-vault.db");
        let target = root.join("target");
        fs::write(&target, b"x").unwrap();
        fs::set_permissions(&target, fs::Permissions::from_mode(0o600)).unwrap();
        symlink(&target, &path).unwrap();
        assert!(preflight(&path).is_err());
        fs::remove_file(&path).unwrap();
        secure_create(&path).unwrap();
        symlink(&target, sibling_with_suffix(&path, "-wal")).unwrap();
        assert!(preflight(&path).is_err());
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn erase_removes_database_and_sidecars_but_retains_content_free_lease() {
        let root = test_dir("erase");
        let path = root.join("prompt-vault.db");
        secure_create(&path).unwrap();
        for sidecar in sqlite_sidecars(&path) {
            secure_create(&sidecar).unwrap();
        }
        let lease = acquire_mutation_lease(&path).unwrap();

        remove_encrypted_files(&path).unwrap();

        assert!(!path.exists());
        assert!(sqlite_sidecars(&path).all(|sidecar| !sidecar.exists()));
        assert!(sibling_with_suffix(&path, ".lock").exists());
        drop(lease);
        fs::remove_dir_all(root).unwrap();
    }
}
